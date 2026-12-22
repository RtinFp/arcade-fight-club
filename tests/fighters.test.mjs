import test from "node:test";
import assert from "node:assert/strict";
import * as game from "../static/core.js";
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
