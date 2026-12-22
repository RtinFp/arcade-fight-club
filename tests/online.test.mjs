import assert from "node:assert/strict";
import test from "node:test";
import * as game from "../static/core.js";
import { playerActions } from "../static/input.js";
import * as online from "../static/online.js";
import { reportMatchResult } from "../static/results.js";

const canvas = { width: 1920, height: 960 };
const nodes = new Map();
function element(id) {
    if (!nodes.has(id)) nodes.set(id, { style: {}, dataset: {}, play() {} });
    return nodes.get(id);
}
globalThis.document = {
    querySelector: key => key === "canvas" ? canvas : element(key),
    getElementById: id => element("#" + id),
};
globalThis.Image = class {};

function start(role) {
    const handlers = {};
    const sent = [];
    globalThis.window = { addEventListener: (name, fn) => handlers[name] = fn };
    globalThis.io = () => ({
        disconnect: () => handlers.disconnect(),
        on: (name, fn) => handlers[name] = fn,
        emit: (name, data) => sent.push({ name, ...data }),
    });
    game.initGameObjects();
    online.initOnline("ring", role, "Alice", "Bobby");
    assert.equal(online.isOnlineConnected(), false);
    handlers.both_joined({ host: "Alice", joiner: "Bobby" });
    return { handlers, sent };
}

test("KO arrives on every tick phase before a leave and only the host posts", async () => {
    let posts = 0;
    globalThis.fetch = async () => { posts++; return { ok: true }; };
    for (const tick of [1, 2, 3]) {
        const host = start("host");
        for (let i = 1; i < tick; i++) online.updateOnlineHost();
        game.player_two.health = 0;
        online.updateOnlineHost();
        online.updateOnlineHost();
        const results = host.sent.filter(packet => packet.state?.gameOver);
        assert.equal(results.length, 1);
        assert.equal(results[0].state.seq, tick);
        assert.equal(game.matchResult.winner, null);
        assert.equal(online.canAdvanceOnline(), false);
        host.handlers.game_state_update(results[0].state);
        assert.equal(game.matchResult.winner, "Alice");
        assert.equal(posts, 1);
        const joiner = start("joiner");
        joiner.handlers.game_state_update(results[0].state);
        joiner.handlers.opponent_left({ winner: "Bobby", loser: "Alice" });
        assert.equal(game.matchResult.winner, "Alice");
        assert.equal(game.player_two.health, 0);
        assert.equal(game.gameState.gameOver, true);
        await reportMatchResult("Alice", "Bobby");
        assert.equal(posts, 1);
    }
});

test("host ignores stale inputs and stops after a stalled connection", () => {
    const { handlers, sent } = start("host");
    handlers.opponent_action({ seq: 4, left: true, melee: true });
    handlers.opponent_action({ seq: 3, right: true });
    assert.ok(playerActions.player_two.left && playerActions.player_two.melee);
    for (let i = 0; i < 30; i++) online.updateOnlineHost();
    assert.equal(sent.at(-1).state.ack, 4);
    assert.equal(playerActions.player_two.left, false);
});

for (const hz of [60, 120, 144]) {
    test(`joiner at ${hz} Hz replays turns and jumps with late updates`, () => {
        const { handlers, sent } = start("joiner");
        const deliver = handlers.game_state_update;
        const base = { x: 900, y: 504, vx: 0, vy: 0, hitstun: 0, jumpCooldown: 0,
            health: 100, power: 0, facing: -1, sprite: "idle", frame: 0 };
        const snapshot = (seq, ack, x) => ({
            seq, ack, heldTicks: 0, t: seq * game.TICK_MS,
            p1: { ...base, x: 180 }, p2: { ...base, x },
        });
        deliver(snapshot(3, 0, 900));
        const input = playerActions.player_two;
        input.left = true;
        let tick = 0;
        for (let frame = 1; frame <= hz; frame++) {
            const steps = Math.floor(frame * 60 / hz) - tick;
            if (steps) {
                tick++;
                if (tick === 13) {
                    input.left = false;
                    input.right = true;
                    input.jump = true;
                }
                if (tick === 19) input.right = false;
                // Delays alternate between 100 and 150 ms. Ignore a stale pose.
                if (tick === 10) deliver(snapshot(6, 3, 855));
                if (tick === 16) deliver(snapshot(9, 6, 810));
                if (tick === 19) deliver(snapshot(12, 12, 720));
                if (tick === 20) deliver(snapshot(6, 3, 855));
            }
            online.updateOnlineJoiner(1000 / hz, steps);
            const x = 900 - Math.min(tick, 12) * 15 + Math.min(6, Math.max(0, tick - 12)) * 15;
            assert.equal(game.player_two.position.x, x);
            if (tick === 24) assert.ok(game.player_two.position.y < 300);
        }
        assert.equal(sent.filter(packet => packet.action?.jump).length, 1);
        handlers.pause_sync({ paused: true });
        handlers.pause_sync({ paused: false });
        deliver(snapshot(70, 60, 810));
        online.updateOnlineJoiner(game.TICK_MS, 1);
        assert.deepEqual(game.player_two.position, { x: 810, y: 504 });
    });
}

test("pause freezes the host's jump and discards old movement on resume", () => {
    const host = start("host");
    game.player_two.position = { x: 900, y: 245 };
    online.updateOnlineHost();
    host.handlers.pause_request();
    const paused = host.sent.at(-1);
    assert.ok(paused.paused);
    host.handlers.pause_request();
    const resumed = host.sent.at(-1);
    const joiner = start("joiner");
    playerActions.player_two.left = true;
    joiner.handlers.pause_sync(paused);
    online.updateOnlineJoiner(game.TICK_MS, 1);
    assert.deepEqual(game.player_two.position, { x: 900, y: 245 });
    assert.equal(playerActions.player_two.left, false);
    joiner.handlers.pause_sync(resumed);
    joiner.handlers.game_state_update({ ...paused, p2: { ...paused.p2, x: 600 }, t: 1 });
    online.updateOnlineJoiner(game.TICK_MS, 1);
    assert.equal(game.player_two.position.x, 900);
});

test("neither end of a broken connection can claim a win", () => {
    for (const role of ["host", "joiner"]) {
        for (const event of ["disconnect", "opponent_disconnected", "opponent_left"]) {
            const { handlers } = start(role);
            handlers[event]({ reason: "transport close", winner: "Alice", loser: "Bobby" });
            assert.equal(game.gameState.fight, false);
            assert.equal(game.matchResult.winner, null);
            assert.match(element("#log_title").textContent, /No score/);
            handlers.both_joined({ host: "Alice", joiner: "Bobby" });
            assert.equal(game.gameState.fight, false);
        }
    }
});

test("a joiner punch starts before the first packet and never replays on a late echo", () => {
    const { handlers, sent } = start("joiner");
    const fighter = game.player_two;
    playerActions.player_two.melee = true;
    online.updateOnlineJoiner(game.TICK_MS, 1);
    assert.equal(fighter.image, fighter.sprites.hit.image);
    assert.equal(sent.at(-1).action.melee, true);
    assert.equal(game.player_one.health, 100);
    const pose = { x: 900, y: 504, vx: 0, vy: 0, hitstun: 0, jumpCooldown: 0,
        health: 100, power: 0, facing: -1, sprite: "idle", frame: 0 };
    handlers.game_state_update({ seq: 3, t: 50, ack: 0, p1: pose, p2: pose });
    online.updateOnlineJoiner(game.TICK_MS, 1);
    assert.equal(fighter.image, fighter.sprites.hit.image);
    online.updateOnlineJoiner(150, 9);
    playerActions.player_two.melee = true;
    online.updateOnlineJoiner(game.TICK_MS, 1);
    assert.equal(fighter.image, fighter.sprites.idle.image);
    online.updateOnlineJoiner(2000, 120);
    handlers.game_state_update({ seq: 6, t: 100, ack: 1,
        p1: { ...pose, health: 99 }, p2: { ...pose, sprite: "hit" } });
    online.updateOnlineJoiner(game.TICK_MS, 1);
    assert.equal(fighter.image, fighter.sprites.idle.image);
    assert.equal(game.player_one.health, 99);
});

test("the joiner predicts charged combos and respects stun and cooldowns", () => {
    for (const [extra, expected] of [
        [{}, "kick"], [{ power: 90 }, "idle"], [{ specialCooldown: 10 }, "idle"],
        [{ hitstun: 10, sprite: "getHit" }, "getHit"],
    ]) {
        const { handlers } = start("joiner");
        const pose = { x: 900, y: 504, vx: 0, vy: 0, hitstun: 0, jumpCooldown: 0,
            health: 100, power: 100, facing: -1, sprite: "idle", frame: 0, ...extra };
        handlers.game_state_update({ seq: 3, t: 50, ack: 0, p1: pose, p2: pose });
        playerActions.player_two.special = true;
        online.updateOnlineJoiner(game.TICK_MS, 1);
        assert.equal(game.player_two.image, game.player_two.sprites[expected].image);
        assert.equal(game.player_two.power_c, pose.power);
    }
});

test("slow links skip queued poses, prioritize damage and resume with current positions", () => {
    const { handlers, sent } = start("host");
    const frames = () => sent.filter(p => p.state).map(p => p.state);
    for (let i = 0; i < 120; i++) online.updateOnlineHost();
    assert.equal(frames().length, 8);
    game.player_one.health--;
    online.updateOnlineHost();
    assert.equal(frames().at(-1).seq, 121);
    handlers.opponent_action({ seq: 60, frame: 121, sentAt: 123 });
    game.player_two.position.x = 333;
    online.updateOnlineHost();
    online.updateOnlineHost();
    online.updateOnlineHost();
    assert.equal(frames().at(-1).seq, 124);
    assert.equal(frames().at(-1).p2.x, 333);
    assert.equal(frames().at(-1).inputTime, 123);
    assert.match(document.title, /\d+ ms$/);
});

test("joiner acknowledges the most recent snapshot and sends taps between heartbeats", () => {
    const { handlers, sent } = start("joiner");
    const pose = { x: 900, y: 504, vx: 0, vy: 0, hitstun: 0, jumpCooldown: 0,
        health: 100, power: 0, facing: -1, sprite: "idle", frame: 0 };
    handlers.game_state_update({ seq: 6, t: 100, ack: 0, p1: pose, p2: pose });
    online.updateOnlineJoiner(game.TICK_MS, 1);
    assert.equal(sent.at(-1).action.frame, 6);
    playerActions.player_two.melee = true;
    online.updateOnlineJoiner(game.TICK_MS, 1);
    assert.equal(sent.at(-1).action.seq, 2);
    assert.equal(sent.at(-1).action.melee, true);
    assert.ok(Number.isFinite(sent.at(-1).action.sentAt));
});

test("a silent connection freezes both roles, recovers on new data or ends without scoring", () => {
    const host = start("host");
    for (let i = 0; i < 3; i++) online.updateOnlineHost();
    const frame = host.sent.at(-1).state;
    assert.equal(online.canAdvanceOnline(performance.now() + 1600), false);
    assert.match(element("#ready_title").textContent, /Waiting for connection/);
    host.handlers.opponent_action({ seq: 6, frame: frame.seq });
    assert.equal(online.canAdvanceOnline(), true);
    assert.equal(element("#ready").style.display, "none");
    assert.equal(online.canAdvanceOnline(performance.now() + 6100), false);
    assert.equal(game.matchResult.winner, null);
    assert.equal(game.gameState.gameOver, true);

    const joiner = start("joiner");
    assert.equal(online.canAdvanceOnline(performance.now() + 1600), false);
    assert.equal(joiner.sent.at(-1).action.left, false);
    joiner.handlers.game_state_update(frame);
    assert.equal(online.canAdvanceOnline(), true);
    joiner.handlers.pause_sync({ paused: true });
    assert.equal(online.canAdvanceOnline(performance.now() + 30000), true);
    assert.equal(game.gameState.gameOver, false);
});

test("a host losing contact during a knockout cannot claim an unconfirmed result", () => {
    const { handlers, sent } = start("host");
    game.player_two.health = 0;
    online.updateOnlineHost();
    assert.equal(game.gameState.fight, false);
    handlers.disconnect();
    handlers.game_state_update(sent.at(-1).state);
    assert.equal(game.matchResult.winner, null);
    assert.match(element("#log_title").textContent, /No score/);
});

test("the host spaces movement updates on an 800 ms round trip and sends hits immediately", () => {
    const realClock = globalThis.performance;
    let tick = 0;
    try {
        globalThis.performance = { now: () => tick * game.TICK_MS };
        const { handlers, sent } = start("host");
        const frames = new Map();
        for (tick = 1; tick <= 300; tick++) {
            if (frames.has(tick - 48)) {
                handlers.opponent_action({ seq: tick, frame: tick - 48 });
            }
            if (tick === 300) game.player_two.health--;
            online.updateOnlineHost();
            const state = sent.at(-1).state;
            if (state?.seq === tick) frames.set(tick, state);
        }
        const steady = [...frames.keys()].filter(t => t > 150 && t < 300);
        assert.ok(steady.length >= 20);
        for (let i = 1; i < steady.length; i++) {
            assert.equal(steady[i] - steady[i - 1], 7);
        }
        assert.equal(frames.get(300).p2.health, 99);
    } finally {
        globalThis.performance = realClock;
    }
});

test("online stats count distinct round trips and clear on pause, stall and disconnect", () => {
    const clock = globalThis.performance;
    let now = 0;
    try {
        globalThis.performance = { now: () => now };
        const { handlers } = start("joiner");
        const stats = element("#net-stats");
        assert.equal(stats.hidden, true);
        const reply = (seq, sent, arrival) => {
            now = arrival;
            handlers.game_state_update({ seq, t: seq * game.TICK_MS, inputTime: sent });
        };
        reply(3, 10, 50);
        reply(6, 10, 100);
        reply(9, 110, 170);
        for (let i = 1; i <= 60; i++) online.canAdvanceOnline(i * 1000 / 60);
        assert.equal(stats.hidden, false);
        assert.equal(stats.dataset.signal, "good");
        assert.equal(element("#net-ping").textContent, "45ms");
        assert.equal(element("#net-jitter").textContent, "20ms");
        assert.equal(element("#net-fps").textContent, 60);
        handlers.pause_sync({ paused: true });
        assert.equal(stats.hidden, true);
        handlers.pause_sync({ paused: false });
        reply(15, 200, 500);
        online.canAdvanceOnline(1200);
        assert.equal(stats.dataset.signal, "poor");
        assert.equal(element("#net-jitter").textContent, "--");
        online.canAdvanceOnline(2100);
        assert.equal(stats.hidden, true);
        handlers.disconnect();
        assert.equal(stats.hidden, true);
        assert.doesNotMatch(document.title, / ms$/);
    } finally {
        globalThis.performance = clock;
    }
});
