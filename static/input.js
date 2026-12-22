// input.js
import { gameState } from './core.js';
import { ACTIONS, STANDARD_MAPPING, LOCAL_P1_MAPPING, LOCAL_P2_MAPPING } from './inputMapping.js';

// Store active actions for each player (will be set by key events)
// These flags are consumed by the main loop.
export const playerActions = {
    player_one: {
        left: false,
        right: false,
        jump: false,
        melee: false,
        special: false,
    },
    player_two: {
        left: false,
        right: false,
        jump: false,
        melee: false,
        special: false,
    }
};

export function clearInputs() {
    for (const actions of Object.values(playerActions)) {
        for (const action of Object.keys(actions)) actions[action] = false;
    }
}

export function initInput(gameMode, isHost, playerRole, playerOneObj, playerTwoObj) {
    // Store references if needed (not strictly required now)
    window._p1 = playerOneObj;
    window._p2 = playerTwoObj;

    const local = gameMode === "local";
    const joiner = gameMode === "online" && !isHost;
    const bindings = local ? [LOCAL_P1_MAPPING, LOCAL_P2_MAPPING] : [STANDARD_MAPPING];

    function handleKey(event, down) {
        const index = bindings.findIndex(mapping => mapping[event.code]);
        if (index < 0) return;
        event.preventDefault();
        if (!gameState.fight || event.repeat) return;
        const action = bindings[index][event.code];
        const input = index === 1 || joiner ? playerActions.player_two : playerActions.player_one;
        // Keep a quick tap until the next simulation step consumes it.
        if (down || action === ACTIONS.LEFT || action === ACTIONS.RIGHT) input[action] = down;
    }

    window.addEventListener("keydown", event => handleKey(event, true));
    window.addEventListener("keyup", event => handleKey(event, false));
    window.addEventListener("blur", clearInputs);
}

// Helper to reset jump flag after processing (called from main loop)
export function resetJumpFlag(player) {
    if (player === 'one') {
        playerActions.player_one.jump = false;
    } else {
        playerActions.player_two.jump = false;
    }
}

export function resetActionFlags(player) {
    if (player === 'one') {
        playerActions.player_one.melee = false;
        playerActions.player_one.special = false;
    } else {
        playerActions.player_two.melee = false;
        playerActions.player_two.special = false;
    }
}