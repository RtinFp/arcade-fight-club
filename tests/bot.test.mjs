import test from "node:test";
import assert from "node:assert/strict";
import * as game from "../static/core.js";
import { playerActions } from "../static/input.js";
import { setBotReferences, updateAI } from "../static/bot.js";

const canvas = { width: 1920, height: 960 };
globalThis.Image = class {};
globalThis.document = { querySelector: () => canvas };
const actions = playerActions.player_two;

function setup(distance) {
    game.initGameObjects();
    game.gameState.fight = true;
    const bot = game.player_two;
    bot.position = { x: 1000, y: 504 };
    game.player_one.position = { x: 1000 - distance, y: 504 };
    setBotReferences(game.player_one, bot);
    return bot;
}

test("bot sees a delayed opponent and does not waste a charged attack across the arena", t => {
    t.mock.method(Math, "random", () => 0.4);
    const bot = setup(650);
    bot.power_c = 100;
    for (let tick = 0; tick < 10; tick++) updateAI();
    game.player_one.position.x = 1100;
    updateAI();
    assert.ok(actions.left);
    assert.ok(!actions.special);
    for (let tick = 0; tick < 12; tick++) updateAI();
    assert.equal(bot.facing, 1);
    assert.ok(actions.special);
});

test("a missed punch can invite a counter, followed by an opening", t => {
    t.mock.method(Math, "random", () => 0.7);
    setup(220);
    game.player_one.melee = true;
    updateAI();
    game.player_one.melee = false;
    for (let tick = 0; tick < 10; tick++) updateAI();
    assert.ok(actions.melee);
    for (let tick = 0; tick < 18; tick++) {
        updateAI();
        assert.ok(!actions.melee && !actions.special);
    }
});

test("bot backs off, jumps or hesitates and stops while stunned", t => {
    const random = t.mock.method(Math, "random", () => 0.7);
    const bot = setup(220);
    for (let tick = 0; tick < 11; tick++) updateAI();
    assert.ok(actions.right);
    bot.applyHitstun(10);
    updateAI();
    assert.ok(Object.values(actions).every(value => !value));
    random.mock.mockImplementation(() => 0.95);
    setup(220);
    for (let tick = 0; tick < 11; tick++) updateAI();
    assert.ok(actions.jump);
});
