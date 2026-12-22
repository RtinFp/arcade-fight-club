import {
    player_one,
    player_two,
    gameState,
    TICK_MS,
    arenaX,
    applyMovement,
    stepMovement,
    flat_point,
} from "./core.js";
import { reportMatchResult } from "./results.js";
import { clearInputs, playerActions } from "./input.js";

let socket = null;
let roomId;
let isHost;
let narrator_title;
let tyler_title;
let connectionAlive = true;
let matchEnded = false;
let simTick = 0;
let inputTick = 0;
let previousInput = null;
let lastInput = 0;
let receivedAt = 0;
const SEND_EVERY_TICKS = 3;
const INPUT_TIMEOUT = 30;
const INTERP_DELAY_MS = 50;
const snapshotBuffer = [];
const unconfirmed = [];
let playbackTime = null;
let lastReconcileSeq = -1;
let prediction = null;
let correctionX = 0;
let correctionY = 0;

function getSpriteName(player) {
    if (player.image === player.sprites.hit.image) return "hit";
    if (player.image === player.sprites.kick.image) return "kick";
    if (player.image === player.sprites.getHit.image) return "getHit";
    if (player.image === player.sprites.run.image) return "run";
    if (player.image === player.sprites.return.image) return "return";
    if (player.image === player.sprites.jump.image) return "jump";
    return "idle";
}

function round1(n) {
    return Math.round(Number(n) * 10) / 10;
}

function applyHudNames(hostName, joinerName) {
    if (hostName) {
        narrator_title = hostName;
        window.PLAYER_ONE_NAME = hostName;
        const el = document.querySelector(".narrator_title");
        if (el) el.innerText = hostName;
    }
    if (joinerName) {
        tyler_title = joinerName;
        window.PLAYER_TWO_NAME = joinerName;
        const el = document.querySelector(".tyler_title");
        if (el) el.innerText = joinerName;
    }
}

function clearRemoteInputs() {
    const remote = playerActions.player_two;
    remote.left = false;
    remote.right = false;
    remote.jump = false;
    remote.melee = false;
    remote.special = false;
}

function endMatchFromPeerLeave(data) {
    // Real KO already happened — don't turn a Club/OK leave into a second trophy.
    if (matchEnded || gameState.gameOver) {
        matchEnded = true;
        connectionAlive = false;
        return;
    }
    matchEnded = true;
    connectionAlive = false;
    gameState.fight = false;
    gameState.gameOver = true;
    clearRemoteInputs();

    const ready = document.getElementById("ready");
    if (ready) ready.style.display = "none";

    const winner = data && data.winner;
    const loser = data && data.loser;
    const log = document.querySelector("#log");
    const title = document.querySelector("#log_title");
    if (log) log.style.display = "flex";

    if (winner && loser) {
        reportMatchResult(winner, loser);
        if (title) {
            title.innerHTML = winner + " wins!<br><span style='font-size:0.55em'>opponent left</span>";
        }
    } else if (title) {
        title.innerHTML = "Opponent left";
    }
}

function showDisconnectMessage(msg) {
    endMatchFromPeerLeave(null);
    const title = document.querySelector("#log_title");
    if (title && msg) title.textContent = msg;
}

function applyRemoteAction(input) {
    if (!gameState.fight || gameState.gameOver || !input) return;
    if (!Number.isSafeInteger(input.seq) || input.seq <= lastInput) return;
    lastInput = input.seq;
    receivedAt = simTick;
    const remote = playerActions.player_two;
    remote.left = !!input.left;
    remote.right = !!input.right;
    // Multiple packets can arrive between ticks. Keep taps until consumed.
    remote.jump ||= !!input.jump;
    remote.melee ||= !!input.melee;
    remote.special ||= !!input.special;
}

function packPlayer(player) {
    return {
        x: round1(player.position.x),
        y: round1(player.position.y),
        vx: round1(player.velocity.x),
        vy: round1(player.velocity.y),
        hitstun: player.hitstunTicks,
        jumpCooldown: player.jumpCooldown,
        health: player.health,
        power: player.power_c,
        facing: player.facing,
        sprite: getSpriteName(player),
        frame: player.frames_current,
        dodgeFlash: player.dodgeFlashTicks > 0,
    };
}

function pushSnapshot(state) {
    if (!Number.isSafeInteger(state.seq) || !Number.isFinite(state.t)) return;
    if (snapshotBuffer.length && state.seq <= snapshotBuffer.at(-1).seq) return;
    snapshotBuffer.push(state);
    if (snapshotBuffer.length > 8) snapshotBuffer.shift();
}

// Render the opponent one update behind. Coast for at most two ticks
// when a packet is late, and skip old frames after a longer stall.
function sampleOpponent(dt, newest) {
    const target = newest.t - INTERP_DELAY_MS;
    if (playbackTime === null || target - playbackTime > 100) {
        playbackTime = target;
    } else {
        playbackTime += dt;
        playbackTime += (target - playbackTime) * (1 - Math.exp(-dt / 150));
    }
    playbackTime = Math.max(snapshotBuffer[0].t, Math.min(playbackTime, newest.t + 2 * TICK_MS));
    const index = snapshotBuffer.findIndex(frame => frame.t >= playbackTime);
    if (index === 0) return snapshotBuffer[0].p1;
    if (index < 0) {
        const p = newest.p1;
        const ticks = (playbackTime - newest.t) / TICK_MS;
        return { ...p, x: p.x + p.vx * ticks, y: p.y + p.vy * ticks };
    }
    const a = snapshotBuffer[index - 1];
    const b = snapshotBuffer[index];
    const fraction = (playbackTime - a.t) / (b.t - a.t);
    return {
        ...(fraction < 0.5 ? a.p1 : b.p1),
        x: a.p1.x + (b.p1.x - a.p1.x) * fraction,
        y: a.p1.y + (b.p1.y - a.p1.y) * fraction,
    };
}

function applyPose(player, pose) {
    player.position.x = arenaX(pose.x, player.width, document.querySelector("canvas").width);
    player.position.y = pose.y;
    player.velocity.x = 0;
    player.velocity.y = 0;
    player.health = pose.health;
    player.power_c = pose.power;
    player.facing = pose.facing;
    player.dodgeFlashTicks = pose.dodgeFlash ? 2 : 0;
    player.applyRemoteVisual(pose.sprite, pose.frame);
}

function predictStep(input, canvas) {
    if (prediction.hitstun > 0) {
        prediction.hitstun--;
        prediction.velocity.x = 0;
    } else {
        applyMovement(prediction, input, canvas);
    }
    stepMovement(prediction, canvas);
}

function reconcile(state, canvas) {
    const pose = state.p2;
    const wasPredicting = prediction !== null;
    prediction = {
        position: { x: pose.x, y: pose.y },
        velocity: { x: pose.vx, y: pose.vy },
        facing: pose.facing,
        width: player_two.width,
        height: player_two.height,
        jumpCooldown: pose.jumpCooldown,
        hitstun: pose.hitstun,
    };

    // The host continues walking between input packets. Skip those held
    // ticks too, but never skip a turn or jump it hasn't seen yet.
    while (unconfirmed.length && unconfirmed[0].seq <= state.ack) unconfirmed.shift();
    let held = state.heldTicks;
    for (const input of unconfirmed) {
        if (held > 0 && !input.changed) {
            held--;
            continue;
        }
        held = 0;
        predictStep(input, canvas);
    }

    // Smooth only the drawing. Never feed a visual correction into physics.
    const smooth = wasPredicting && !pose.hitstun && gameState.fight;
    correctionX = smooth ? player_two.position.x - prediction.position.x : 0;
    correctionY = smooth ? player_two.position.y - prediction.position.y : 0;
    applyPose(player_two, pose);
    lastReconcileSeq = state.seq;
}

function stepJoiner(canvas) {
    const actions = playerActions.player_two;
    const changed = !previousInput ||
        actions.left !== previousInput.left || actions.right !== previousInput.right ||
        actions.jump || actions.melee || actions.special;
    const input = { ...actions, seq: ++inputTick, changed };
    previousInput = input;
    unconfirmed.push(input);
    if (unconfirmed.length > 60) unconfirmed.shift();
    if (changed || inputTick % SEND_EVERY_TICKS === 0) {
        emitJoinerAction(input);
    }
    actions.jump = actions.melee = actions.special = false;
    if (prediction) predictStep(input, canvas);
}

function drawPrediction(pose, dt, canvas) {
    const decay = Math.exp(-dt / 55);
    correctionX *= decay;
    correctionY *= decay;
    if (Math.abs(correctionX) < 0.5) correctionX = 0;
    if (Math.abs(correctionY) < 0.5) correctionY = 0;
    player_two.position.x = arenaX(prediction.position.x + correctionX, player_two.width, canvas.width);
    player_two.position.y = Math.min(prediction.position.y + correctionY,
        canvas.height - flat_point - player_two.height);
    player_two.facing = prediction.facing;
    if (["hit", "kick", "getHit"].includes(pose.sprite)) return;
    const { x, y } = prediction.velocity;
    const sprite = y < 0 ? "jump" : x < 0 ? "return" : x > 0 ? "run" : "idle";
    player_two.applyRemoteVisual(sprite, pose.frame);
}

function applyUiBars(state) {
    document.querySelector("#player_one_health_bar").style.width = state.p1.health + "%";
    document.querySelector("#player_two_health_bar").style.width = state.p2.health + "%";
    document.querySelector("#player_one_combo_bar").style.width = state.p1.power + "%";
    document.querySelector("#player_two_combo_bar").style.width = state.p2.power + "%";

    if (state.p1.power >= 50) document.getElementById("player_one_combo_bar").style.background = "yellow";
    if (state.p1.power >= 100) document.getElementById("player_one_combo_bar").style.background = "rgb(0,255,0)";
    if (state.p2.power >= 50) document.getElementById("player_two_combo_bar").style.background = "yellow";
    if (state.p2.power >= 100) document.getElementById("player_two_combo_bar").style.background = "rgb(0,255,0)";
}

function applyGameOverFromState(state) {
    if (matchEnded || gameState.gameOver) return;

    const p1Dead = Number(state.p1 && state.p1.health) <= 0;
    const p2Dead = Number(state.p2 && state.p2.health) <= 0;
    if (!state.gameOver || (!p1Dead && !p2Dead)) return;
    if (typeof state.winner !== "string" || !state.winner) return;

    gameState.fight = false;
    gameState.gameOver = true;
    matchEnded = true;
    applyPose(player_one, state.p1);
    applyPose(player_two, state.p2);
    applyUiBars(state);
    document.getElementById("ready").style.display = "none";

    document.querySelector("#log").style.display = "flex";
    document.querySelector("#log_title").textContent = state.winner + " wins!";
    const p1Name = window.PLAYER_ONE_NAME || narrator_title;
    const p2Name = window.PLAYER_TWO_NAME || tyler_title;
    if (state.winner === p1Name) {
        // Host already posted the score from the sim tick.
        reportMatchResult(p1Name, p2Name, { record: false });
    } else {
        reportMatchResult(p2Name, p1Name, { record: false });
    }
}

function resetJoinerBuffer() {
    snapshotBuffer.length = 0;
    playbackTime = null;
    unconfirmed.length = 0;
    prediction = null;
    previousInput = null;
    correctionX = correctionY = 0;
    lastReconcileSeq = -1;
}

function emitJoinerAction(action) {
    if (!connectionAlive || !socket || !roomId) return;
    socket.emit("player_action", { room: roomId, action });
}

export function getSocket() {
    return socket;
}

export function getRoomId() {
    return roomId;
}

export function isOnlineConnected() {
    return connectionAlive && !!socket && !matchEnded;
}

export function isMatchEnded() {
    return matchEnded || gameState.gameOver;
}

export function emitPauseSync(paused) {
    if (!isOnlineConnected() || !roomId) return;
    socket.emit("pause_sync", { room: roomId, paused });
}

export function emitPauseRequest() {
    if (!isOnlineConnected() || !roomId) return;
    socket.emit("pause_request", { room: roomId });
}

export function leaveMatch(onDone) {
    if (matchEnded) {
        if (onDone) onDone();
        return;
    }
    matchEnded = true;
    gameState.fight = false;
    gameState.gameOver = true;
    clearRemoteInputs();

    const finish = () => {
        connectionAlive = false;
        if (onDone) onDone();
    };

    if (socket && roomId && connectionAlive) {
        socket.emit("leave_match", { room: roomId });
        // Give the leave packet a moment to flush before unload.
        setTimeout(finish, 200);
    } else {
        finish();
    }
}

export function initOnline(room, role, narrator, tyler) {
    roomId = room;
    isHost = role === "host";
    narrator_title = narrator;
    tyler_title = tyler;
    connectionAlive = true;
    matchEnded = false;
    simTick = inputTick = lastInput = receivedAt = 0;
    resetJoinerBuffer();
    clearInputs();

    socket = io({
        withCredentials: true,
        transports: ["websocket"],
        upgrade: false,
    });

    socket.on("disconnect", () => {
        if (matchEnded || gameState.gameOver) return;
        clearInputs();
        showDisconnectMessage("Connection lost");
    });

    socket.on("connect_error", () => {
        showDisconnectMessage("Could not connect");
    });

    socket.on("join_error", (data) => {
        showDisconnectMessage((data && data.message) || "Join failed");
    });

    socket.emit("join_game", { room: roomId, player: role });

    socket.on("both_joined", (data) => {
        if (matchEnded) return;
        if (data) {
            applyHudNames(data.host, data.joiner);
        }
        // Drop waiting-room snapshots so the joiner doesn't replay idle poses.
        if (!isHost) resetJoinerBuffer();
        gameState.fight = true;
        gameState.gameOver = false;
        document.getElementById("ready").style.display = "none";
        document.getElementById("song").play();
    });

    socket.on("opponent_left", (data) => {
        endMatchFromPeerLeave(data || {});
    });

    socket.on("opponent_disconnected", () => {
        endMatchFromPeerLeave({});
    });

    if (isHost) {
        socket.on("opponent_action", (actionData) => {
            applyRemoteAction(actionData);
        });

        socket.on("pause_request", () => {
            if (matchEnded || gameState.gameOver || !connectionAlive) return;
            if (gameState.fight) {
                gameState.fight = false;
                clearInputs();
                document.getElementById("ready").style.display = "flex";
                emitPauseSync(true);
            } else {
                gameState.fight = true;
                document.getElementById("ready").style.display = "none";
                document.getElementById("song").play();
                emitPauseSync(false);
            }
        });
    } else {
        socket.on("game_state_update", (state) => {
            if (matchEnded) return;
            if (state.gameOver) {
                applyGameOverFromState(state);
                return;
            }
            pushSnapshot(state);
        });

        window.addEventListener("blur", () => {
            if (!gameState.fight || matchEnded) return;
            clearInputs();
            emitJoinerAction({ seq: ++inputTick, left: false, right: false });
        });

        socket.on("pause_sync", (data) => {
            if (data.paused) {
                gameState.fight = false;
                clearInputs();
                resetJoinerBuffer();
                document.getElementById("ready").style.display = "flex";
            } else {
                gameState.fight = true;
                document.getElementById("ready").style.display = "none";
                document.getElementById("song").play();
            }
        });
    }
}

export function updateOnlineHost() {
    if (!isHost || !connectionAlive || !socket || matchEnded) return;
    simTick += 1;
    if (simTick - receivedAt >= INPUT_TIMEOUT) clearRemoteInputs();
    const gameOver = player_one.health <= 0 || player_two.health <= 0;
    if (!gameOver && simTick % SEND_EVERY_TICKS !== 0) return;

    let winner = null;
    const p1Name = window.PLAYER_ONE_NAME || narrator_title;
    const p2Name = window.PLAYER_TWO_NAME || tyler_title;
    if (player_one.health <= 0) winner = p2Name;
    else if (player_two.health <= 0) winner = p1Name;

    const state = {
        seq: simTick,
        ack: lastInput,
        heldTicks: lastInput ? simTick - receivedAt - 1 : 0,
        t: simTick * TICK_MS,
        p1: packPlayer(player_one),
        p2: packPlayer(player_two),
        fightActive: gameState.fight,
        gameOver,
        winner,
    };
    socket.emit("game_state", { room: roomId, state });

    if (gameOver) matchEnded = true;
}

export function updateOnlineJoiner(frameMs, steps) {
    if (isHost || matchEnded || !gameState.fight) return;
    const canvas = document.querySelector("canvas");
    const newest = snapshotBuffer.at(-1);
    if (newest && newest.seq !== lastReconcileSeq) {
        reconcile(newest, canvas);
        applyUiBars(newest);
    }
    for (let i = 0; i < steps; i++) stepJoiner(canvas);
    if (!newest) return;

    const opponent = { ...sampleOpponent(frameMs, newest) };
    opponent.y = Math.min(opponent.y, canvas.height - flat_point - player_one.height);
    applyPose(player_one, opponent);
    player_one.health = newest.p1.health;
    player_one.power_c = newest.p1.power;
    drawPrediction(newest.p2, frameMs, canvas);
}
