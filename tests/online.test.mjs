import assert from "node:assert/strict";
import test from "node:test";
import * as game from "../static/core.js";
import * as online from "../static/online.js";
import { reportMatchResult } from "../static/results.js";

const canvas = { width: 1920, height: 960 };
const nodes = new Map();
function element(id) {
    if (!nodes.has(id)) nodes.set(id, { style: {}, play() {} });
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
        on: (name, fn) => handlers[name] = fn,
        emit: (name, data) => sent.push({ name, ...data }),
    });
    game.initGameObjects();
    online.initOnline("ring", role, "Alice", "Bobby");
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
        const joiner = start("joiner");
        joiner.handlers.game_state_update(results[0].state);
        joiner.handlers.opponent_left({ winner: "Bobby", loser: "Alice" });
        assert.equal(game.matchResult.winner, "Alice");
        assert.equal(game.player_two.health, 0);
        assert.equal(game.gameState.gameOver, true);
        await reportMatchResult("Alice", "Bobby");
        assert.equal(posts, 0);
    }
});
