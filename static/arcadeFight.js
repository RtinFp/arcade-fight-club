import {
    matchResult,
    melee_box,
    combo_box,
    background_img,
    city,
    flat,
    player_one,
    player_two,
    initGameObjects,
    applyMovement,
    gameState,
    TICK_MS,
    MAX_FRAME_MS,
    MAX_STEPS_PER_FRAME,
} from "./core.js";
import { reportMatchResult } from "./results.js";
import { initInput, playerActions, clearInputs, resetJumpFlag, resetActionFlags } from "./input.js";
import { updateAI, setBotReferences } from "./bot.js";
import {
    initOnline,
    updateOnlineHost,
    updateOnlineJoiner,
    emitPauseSync,
    emitPauseRequest,
    leaveMatch,
    isOnlineConnected,
    isMatchEnded,
} from "./online.js";

let gameMode, narrator_title, tyler_title;

document.addEventListener("DOMContentLoaded", () => {
    gameMode = window.GAME_MODE || "local";
    narrator_title =
        window.PLAYER_ONE_NAME || document.querySelector(".narrator_title").innerHTML;
    tyler_title =
        window.PLAYER_TWO_NAME || document.querySelector(".tyler_title").innerHTML;

    const p1Controls = document.querySelector(".p1_controls");
    const p2Controls = document.querySelector(".p2_controls");
    if (gameMode === "local") {
        p1Controls.textContent = "A/F Move   W Jump   D Punch   S Combo";
        p2Controls.textContent = "J/; Move   O Jump   K Punch   L Combo";
    } else {
        const controls = "A/D Move   W Jump   L Punch   K Combo";
        const joiner = gameMode === "online" && window.PLAYER_ROLE === "joiner";
        p1Controls.textContent = joiner ? "Opponent" : controls;
        p2Controls.textContent = joiner ? controls : gameMode === "bot" ? "CPU" : "Opponent";
    }

    initGameObjects();
    setBotReferences(player_one, player_two);

    const isHost = window.PLAYER_ROLE === "host";
    initInput(gameMode, isHost, window.PLAYER_ROLE, player_one, player_two);

    if (gameMode === "online") {
        initOnline(window.ROOM_ID, window.PLAYER_ROLE, narrator_title, tyler_title);
    }

    const fightButton = document.getElementById("fight");
    if (fightButton) {
        fightButton.addEventListener("click", () => {
            if (gameMode === "online") {
                if (!isOnlineConnected() || isMatchEnded()) return;
                if (window.PLAYER_ROLE === "host") {
                    gameState.fight = true;
                    document.getElementById("ready").style.display = "none";
                    document.getElementById("song").play();
                    emitPauseSync(false);
                } else {
                    emitPauseRequest();
                }
                return;
            }
            gameState.fight = true;
            gameState.gameOver = false;
            document.getElementById("ready").style.display = "none";
            document.getElementById("song").play();
        });
    }

    const leaveClubForm = document.getElementById("leaveClubForm");
    if (leaveClubForm) {
        leaveClubForm.addEventListener("submit", (e) => {
            if (gameMode !== "online") return;
            e.preventDefault();
            leaveMatch(() => {
                window.location.href = "/";
            });
        });
    }

    window.addEventListener("keydown", (e) => {
        if (e.key !== " " || e.repeat || gameState.gameOver) return;
        e.preventDefault();
        if (gameMode === "online") {
            if (!isOnlineConnected() || isMatchEnded()) return;
            if (window.PLAYER_ROLE === "host") {
                gameState.fight = !gameState.fight;
                if (!gameState.fight) {
                    clearInputs();
                    document.getElementById("ready").style.display = "flex";
                    emitPauseSync(true);
                } else {
                    document.getElementById("ready").style.display = "none";
                    document.getElementById("song").play();
                    emitPauseSync(false);
                }
            } else {
                emitPauseRequest();
            }
        } else {
            gameState.fight = !gameState.fight;
            if (!gameState.fight) {
                clearInputs();
                document.getElementById("ready").style.display = "flex";
            } else {
                document.getElementById("ready").style.display = "none";
                document.getElementById("song").play();
            }
        }
    });

    // Browser close / refresh — best-effort; Club uses leaveMatch with a short delay.
    if (gameMode === "online") {
        window.addEventListener("pagehide", () => {
            leaveMatch();
        });
    }

    function processPlayer(player, actions, playerIndex) {
        // Hitstun: eat inputs until the get-hit window ends (classic FG / Souls stagger).
        if (player.inHitstun()) {
            player.velocity.x = 0;
            if (actions.jump) resetJumpFlag(playerIndex === 0 ? "one" : "two");
            if (actions.melee || actions.special) {
                resetActionFlags(playerIndex === 0 ? "one" : "two");
            }
            return;
        }

        const jumped = applyMovement(player, actions, document.querySelector("canvas"));
        if (actions.left) player.switch_sprite("return");
        else if (actions.right) player.switch_sprite("run");
        else if (!player.melee && !player.combo && player.velocity.y === 0) {
            player.switch_sprite("idle");
        }

        if (jumped) new Audio("./static/sfx/jump.wav").play();
        if (actions.jump) resetJumpFlag(playerIndex === 0 ? "one" : "two");

        if (actions.melee) {
            player.attack();
            resetActionFlags(playerIndex === 0 ? "one" : "two");
        }

        if (actions.special) {
            if (player.power_c >= 100 && player.canSpecial()) {
                player.power();
            }
            resetActionFlags(playerIndex === 0 ? "one" : "two");
        }

        if (player.velocity.y < 0) player.switch_sprite("jump");
    }

    function applyLightConnect(attacker, defender) {
        attacker.melee = false;
        attacker.meleeTicks = 0;
        if (defender.isAirborne()) {
            defender.flashDodge();
            return;
        }
        defender.hit();
        attacker.power_c = Math.min(100, attacker.power_c + 10);
    }

    function applyHeavyConnect(attacker, defender) {
        attacker.combo = false;
        attacker.comboTicks = 0;
        if (defender.isAirborne()) {
            defender.flashDodge();
            return;
        }
        defender.heavyHit();
    }

    // City scroll + sprite sheets — same rate as physics, so 120 Hz monitors don't speed them up.
    function stepScenery() {
        background_img.animate_frames();
        city.animate_frames();
        city.buildings();
        flat.animate_frames();
    }

    function stepPresentation() {
        stepScenery();
        player_one.animate_frames();
        player_two.animate_frames();
    }

    function simulateTick() {
        if (gameMode === "online" && isMatchEnded()) {
            return;
        }

        if (gameState.fight && !gameState.gameOver) {
            processPlayer(player_one, playerActions.player_one, 0);

            if (gameMode === "bot") {
                updateAI();
                processPlayer(player_two, playerActions.player_two, 1);
            } else if (gameMode === "online" && window.PLAYER_ROLE === "host") {
                processPlayer(player_two, playerActions.player_two, 1);
            } else if (gameMode === "local") {
                processPlayer(player_two, playerActions.player_two, 1);
            }
        } else {
            player_one.velocity.x = 0;
            player_two.velocity.x = 0;
        }

        player_one.stepPhysics();
        player_two.stepPhysics();
        stepPresentation();

        if (
            gameState.fight &&
            !gameState.gameOver &&
            (gameMode !== "online" || window.PLAYER_ROLE === "host")
        ) {
            if (melee_box({ box1: player_one, box2: player_two }) && player_one.melee) {
                applyLightConnect(player_one, player_two);
            }
            if (melee_box({ box1: player_two, box2: player_one }) && player_two.melee) {
                applyLightConnect(player_two, player_one);
            }

            if (combo_box({ box1: player_one, box2: player_two }) && player_one.combo) {
                applyHeavyConnect(player_one, player_two);
            }
            if (combo_box({ box1: player_two, box2: player_one }) && player_two.combo) {
                applyHeavyConnect(player_two, player_one);
            }

            if (player_one.health <= 0 || player_two.health <= 0) {
                if (!gameState.gameOver) {
                    gameState.gameOver = true;
                    gameState.fight = false;
                    const p1Name = window.PLAYER_ONE_NAME || narrator_title;
                    const p2Name = window.PLAYER_TWO_NAME || tyler_title;
                    const winner = player_one.health <= 0 ? p2Name : p1Name;
                    document.querySelector("#log").style.display = "flex";
                    document.querySelector("#log_title").innerHTML = winner + " wins!";
                    if (winner === p1Name) {
                        reportMatchResult(p1Name, p2Name);
                    } else {
                        reportMatchResult(p2Name, p1Name);
                    }
                }
            }
        }

        if (gameMode === "online" && window.PLAYER_ROLE === "host") {
            updateOnlineHost();
        }
    }

    function renderMeters(player, id) {
        const health = document.getElementById(id + "_health_bar");
        const power = document.getElementById(id + "_combo_bar");
        const healthWidth = player.health + "%";
        const powerWidth = player.power_c + "%";
        if (health.style.width !== healthWidth) health.style.width = healthWidth;
        if (power.style.width !== powerWidth) {
            power.style.width = powerWidth;
            power.style.background = player.power_c >= 100 ? "#53ff90" :
                player.power_c >= 50 ? "#ffcd38" : "#ff456a";
        }
    }

    function renderFrame() {
        renderMeters(player_one, "player_one");
        renderMeters(player_two, "player_two");
        const canvas = document.querySelector("canvas");
        const c = canvas.getContext("2d");
        c.clearRect(0, 0, canvas.width, canvas.height);

        background_img.draw();
        city.draw();
        flat.draw();

        player_one.draw();
        player_two.draw();
    }

    // Fixed-timestep clock (Gaffer-style accumulator). Paint as fast as the
    // display likes; sim stays at TICK_HZ so movement doesn't track refresh rate.
    let lastTime = performance.now();
    let accumulator = 0;

    function resetClock(now = performance.now()) {
        lastTime = now;
        accumulator = 0;
    }

    document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "visible") resetClock();
    });

    function animate(now) {
        requestAnimationFrame(animate);

        const isJoinerOnline = gameMode === "online" && window.PLAYER_ROLE !== "host";
        const frameMs = Math.min(MAX_FRAME_MS, Math.max(0, now - lastTime));
        lastTime = now;

        // Joiner is a render client — fighters come from interpolated snapshots.
        // City still ticks at TICK_HZ; player sheets are host-authored.
        if (isJoinerOnline) {
            accumulator += frameMs;
            let steps = 0;
            while (accumulator >= TICK_MS && steps < MAX_STEPS_PER_FRAME) {
                stepScenery();
                accumulator -= TICK_MS;
                steps += 1;
            }
            if (steps === MAX_STEPS_PER_FRAME && accumulator >= TICK_MS) {
                accumulator = 0;
            }

            updateOnlineJoiner(frameMs, steps);
            renderFrame();
            return;
        }

        accumulator += frameMs;

        let steps = 0;
        while (accumulator >= TICK_MS && steps < MAX_STEPS_PER_FRAME) {
            simulateTick();
            accumulator -= TICK_MS;
            steps += 1;
        }

        // Drop leftover time if we hit the step cap (lag spike); keeps the match playable.
        if (steps === MAX_STEPS_PER_FRAME && accumulator >= TICK_MS) {
            accumulator = 0;
        }

        renderFrame();
    }

    requestAnimationFrame(animate);
});

export { matchResult };
