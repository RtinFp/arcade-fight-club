import test from "node:test";
import assert from "node:assert/strict";
import * as game from "../static/core.js";
import { initInput, playerActions, resetActionFlags } from "../static/input.js";
import { getMapping } from "../static/inputMapping.js";

const canvas = { width: 1920, height: 960 };
globalThis.document = { querySelector: () => canvas };
globalThis.Image = class {};

test("both keyboards keep movement and attacks", () => {
    for (const keys of [getMapping("local", 0), getMapping("local", 1), getMapping("online", 0)]) {
        assert.deepEqual(Object.values(keys).sort(), ["jump", "left", "melee", "right", "special"]);
    }
    assert.equal(getMapping("local", 1).KeyJ, "left");
});

test("running and jumping at either wall keeps both fighters on screen", () => {
    game.initGameObjects();
    for (const fighter of [game.player_one, game.player_two]) {
        for (const dir of [-1, 1]) {
            for (let tick = 0; tick < 200; tick++) {
                if (tick === 130) fighter.velocity.y = game.players_jump;
                fighter.velocity.x = dir * game.players_velocity;
                fighter.stepPhysics();
                assert.ok(fighter.position.x >= 0);
                assert.ok(fighter.position.x + fighter.width <= canvas.width);
            }
            const edge = fighter.position.x;
            assert.equal(fighter.velocity.x, 0);
            fighter.velocity.x = -dir * game.players_velocity;
            fighter.stepPhysics();
            assert.equal(fighter.position.x, edge - dir * game.players_velocity);
        }
    }
});

test("punches and combos have the same reach after either fighter crosses over", () => {
    game.initGameObjects();
    for (const [hit, reach] of [[game.melee_box, game.MELEE_REACH], [game.combo_box, game.COMBO_REACH]]) {
        for (const box1 of [game.player_one, game.player_two]) {
            const box2 = box1 === game.player_one ? game.player_two : game.player_one;
            box1.position.x = 900;
            for (const dir of [-1, 1]) {
                box1.facing = dir;
                for (const distance of [-160, -10, 0, 80, 150, reach, reach + 1]) {
                    box2.position.x = 900 + dir * distance;
                    assert.equal(hit({ box1, box2 }), distance >= 0 && distance <= reach);
                }
            }
        }
    }
});

test("fighters land on the floor and can jump again on the next press", () => {
    game.initGameObjects();
    const fighter = game.player_one;
    const floor = canvas.height - game.flat_point - fighter.height;
    for (let i = 0; i < 60; i++) fighter.stepPhysics();
    for (let jump = 0; jump < 3; jump++) {
        assert.equal(fighter.position.y, floor);
        assert.ok(game.applyMovement(fighter, { jump: true }, canvas));
        fighter.stepPhysics();
        assert.equal(fighter.isAirborne(), true);
        assert.equal(game.applyMovement(fighter, { jump: true }, canvas), false);
        for (let i = 0; i < 60; i++) fighter.stepPhysics();
    }
});

test("blur releases both directions and a quick punch fires only once", () => {
    const handlers = {};
    globalThis.window = { addEventListener: (name, fn) => handlers[name] = fn };
    game.gameState.fight = true;
    initInput("local", false);
    const key = code => ({ code, preventDefault() {} });
    handlers.keydown(key("KeyD"));
    handlers.keyup(key("KeyD"));
    assert.ok(playerActions.player_one.melee);
    resetActionFlags("one");
    handlers.keydown({ ...key("KeyD"), repeat: true });
    assert.ok(!playerActions.player_one.melee);
    handlers.keydown(key("KeyF"));
    handlers.keydown(key("KeyJ"));
    assert.ok(playerActions.player_one.right && playerActions.player_two.left);
    handlers.blur();
    assert.ok(!playerActions.player_one.right && !playerActions.player_two.left);
});

test("a punch stays visible through its active window but a hit interrupts it", () => {
    game.initGameObjects();
    const fighter = game.player_one;
    fighter.frames_elapsed = 24;
    fighter.attack();
    for (let i = 0; i < game.ATTACK_ACTIVE_TICKS; i++) {
        fighter.animate_frames();
        fighter.switch_sprite("run");
        assert.equal(fighter.image, fighter.sprites.hit.image);
    }
    fighter.switch_sprite("getHit");
    assert.equal(fighter.image, fighter.sprites.getHit.image);
});
