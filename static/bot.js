import { gameState, MELEE_REACH, COMBO_REACH, players_velocity, arenaX } from "./core.js";
import { playerActions } from "./input.js";

const REACTION_TICKS = 10;
const observations = [];
let player, bot;
let direction, commitment, recovering;

export function setBotReferences(p1, p2) {
    player = p1;
    bot = p2;
    observations.length = 0;
    direction = commitment = 0;
    recovering = false;
}

// Commit to a short movement instead of rolling for a new action every frame.
function move(sign, ticks) {
    direction = sign;
    commitment = ticks;
}

function decide(target, canvas) {
    const dx = target.x - bot.position.x;
    const toward = Math.sign(dx) || bot.facing;
    const distance = Math.abs(dx);
    const canRetreat = arenaX(bot.position.x - toward * 90, bot.width, canvas.width)
        === bot.position.x - toward * 90;
    const roll = Math.random();
    const charged = bot.power_c >= 100 && bot.canSpecial();
    const reach = charged ? COMBO_REACH : MELEE_REACH;

    if (distance > reach) {
        const gap = distance - reach;
        if (gap < 120 && roll < 0.18 && !target.missed) {
            move(0, 8); // Wait outside punch range and invite a swing.
        } else {
            const steps = Math.ceil((gap + 45) / players_velocity);
            move(toward, Math.min(steps, 12));
        }
        return;
    }

    bot.facing = toward;
    if (target.airborne) {
        move(canRetreat && distance < 200 ? -toward : 0, 6);
        return;
    }

    // A missed swing leaves an opening. Sometimes hesitate and miss it.
    if (roll < (target.missed ? 0.85 : 0.55) && (charged || bot.canMelee())) {
        const actions = playerActions.player_two;
        if (charged) actions.special = true;
        else actions.melee = true;
        recovering = true;
        move(0, 9);
    } else if (roll > 0.9 && bot.canJump() && !bot.isAirborne()) {
        playerActions.player_two.jump = true;
        move(canRetreat ? -toward : toward, 9);
    } else if (canRetreat && roll > 0.55) {
        move(-toward, 8);
    } else {
        move(0, 7);
    }
}

export function updateAI() {
    const actions = playerActions.player_two;
    actions.left = actions.right = actions.jump = actions.melee = actions.special = false;
    if (!gameState.fight || bot.health <= 0 || player.health <= 0) return;

    observations.push({
        x: player.position.x,
        airborne: player.isAirborne(),
        missed: (player.melee || player.combo) && !bot.inHitstun(),
    });
    if (observations.length <= REACTION_TICKS) return;
    const target = observations.shift();

    if (bot.inHitstun()) {
        recovering = false;
        move(0, 5);
        return;
    }

    if (commitment <= 0) {
        if (recovering) {
            recovering = false;
            const away = Math.sign(bot.position.x - target.x);
            move(Math.random() < 0.55 ? away : 0, 10 + Math.floor(Math.random() * 9));
        } else {
            decide(target, document.querySelector("canvas"));
        }
    }

    actions.left = direction < 0;
    actions.right = direction > 0;
    commitment--;
}
