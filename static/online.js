import {
    player_one,
    player_two,
    gameState,
    clearMatchResult,
    TICK_MS,
    ATTACK_ACTIVE_TICKS,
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
let bothJoined = false;
let waitingForResult = false;
let stalled = false;
let lastProgress = 0;
let nextRetry = 0;
const STALL_MS = 1500;
const DISCONNECT_MS = 6000;
let simTick = 0;
let inputTick = 0;
let previousInput = null;
let lastInput = 0;
let receivedAt = 0;
const SEND_EVERY_TICKS = 3;
const HEARTBEAT_TICKS = 6;
const MAX_PENDING_FRAMES = 8;
const pendingFrames = [];
let lastHealth = null;
let lastInputTime = null;
let previousSentAt;
let previousSample;
let jitterMs;
let statsStart;
let renderedFrames;
let gameTitle;

const INPUT_TIMEOUT = 30;
let frameInterval = SEND_EVERY_TICKS;
let lastFrameTick = 0;
let roundTripMs = null;
const snapshotBuffer = [];
const unconfirmed = [];
let playbackTime = null;
let lastReconcileSeq = -1;
let prediction = null;
let localSwing = null;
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
    resetStats();
    matchEnded = true;
    connectionAlive = false;
    gameState.fight = false;
    gameState.gameOver = true;
    clearInputs();

    const ready = document.getElementById("ready");
    if (ready) ready.style.display = "none";

    const winner = data && data.winner;
    const loser = data && data.loser;
    const log = document.querySelector("#log");
    const title = document.querySelector("#log_title");
    if (log) log.style.display = "flex";

    if (data.reason === "leave" && winner && loser) {
        reportMatchResult(winner, loser);
        if (title) {
            title.innerHTML = winner + " wins!<br><span style='font-size:0.55em'>opponent left</span>";
        }
    } else if (title) {
        title.textContent = "Connection lost. No score.";
    }
}

function showDisconnectMessage(msg) {
    if (matchEnded || gameState.gameOver) return;
    endMatchFromPeerLeave({});
    const title = document.querySelector("#log_title");
    if (title && msg) title.textContent = msg;
}

function resetStats() {
    document.getElementById("net-stats").hidden = true;
    document.title = gameTitle;
    roundTripMs = previousSentAt = previousSample = jitterMs = null;
    renderedFrames = 0;
    statsStart = performance.now();
}

// One clock measures the whole trip through the relay and the other browser.
// Several host frames can acknowledge the same input. Count it only once.
function measureRoundTrip(sentAt, now) {
    if (!Number.isFinite(sentAt) || sentAt > now) return;
    if (previousSentAt !== null && sentAt <= previousSentAt) return;
    const sample = now - sentAt;
    if (previousSample !== null) {
        const delta = Math.abs(sample - previousSample);
        jitterMs = jitterMs === null ? delta : 0.75 * jitterMs + 0.25 * delta;
    }
    roundTripMs = roundTripMs === null ? sample : 0.75 * roundTripMs + 0.25 * sample;
    if (previousSample === null) document.title = gameTitle + " | " + Math.round(roundTripMs) + " ms";
    previousSentAt = sentAt;
    previousSample = sample;
}

function updateStats(now) {
    renderedFrames++;
    const elapsed = now - statsStart;
    if (elapsed < 1000 || roundTripMs === null) return;
    const ping = Math.round(roundTripMs);
    const stats = document.getElementById("net-stats");
    stats.dataset.signal = ping < 100 ? "good" : ping < 200 ? "fair" : "poor";
    document.getElementById("net-ping").textContent = ping + "ms";
    document.getElementById("net-jitter").textContent = jitterMs === null ? "--" : Math.round(jitterMs) + "ms";
    document.getElementById("net-fps").textContent = Math.round(renderedFrames * 1000 / elapsed);
    document.title = gameTitle + " | " + ping + " ms";
    stats.hidden = false;
    statsStart = now;
    renderedFrames = 0;
}

function applyRemoteAction(input) {
    if (!gameState.fight || gameState.gameOver || !input) return;
    if (!Number.isSafeInteger(input.seq) || input.seq <= lastInput) return;
    const ack = pendingFrames.findIndex(frame => frame.seq === input.frame);
    if (ack >= 0) {
        lastProgress = performance.now();
        const sentAt = pendingFrames[ack].sentAt;
        measureRoundTrip(sentAt, lastProgress);
        // Spread frames over the return trip instead of sending a burst,
        // hitting the cap and leaving the opponent frozen until the next ack.
        const ticks = Math.ceil(roundTripMs / ((MAX_PENDING_FRAMES - 1) * TICK_MS));
        frameInterval = Math.max(SEND_EVERY_TICKS, Math.min(9, ticks));
        pendingFrames.splice(0, ack + 1);
    }
    lastInputTime = input.sentAt;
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
        meleeCooldown: player.meleeCooldown,
        specialCooldown: player.specialCooldown,
        meleeTicks: player.meleeTicks,
        comboTicks: player.comboTicks,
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
    lastProgress = performance.now();
    measureRoundTrip(state.inputTime, lastProgress);
    snapshotBuffer.push(state);
    if (snapshotBuffer.length > 8) snapshotBuffer.shift();
}

// Render the opponent one update behind. Coast for at most two ticks
// when a packet is late, and skip old frames after a longer stall.
function sampleOpponent(dt, newest) {
    const interval = (newest.interval ?? SEND_EVERY_TICKS) * TICK_MS;
    const target = newest.t - interval;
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
    let swing = null;
    if (prediction.inHitstun()) {
        prediction.velocity.x = 0;
    } else {
        applyMovement(prediction, input, canvas);
        if (input.melee && prediction.attack()) swing = "hit";
        else if (input.special && prediction.power_c >= 100 && prediction.power()) swing = "kick";
    }
    stepMovement(prediction, canvas);
    prediction.tickAttackWindows();
    return swing;
}

function reconcile(state, canvas) {
    const pose = state.p2;
    const wasPredicting = prediction !== null;
    // Share the fighter's rules and sprite sheets, but replay into a separate
    // position, velocity and attack state. Only the host can deal damage.
    prediction = Object.assign(Object.create(player_two), {
        position: { x: pose.x, y: pose.y },
        velocity: { x: pose.vx, y: pose.vy },
        facing: pose.facing,
        jumpCooldown: pose.jumpCooldown,
        hitstunTicks: pose.hitstun,
        power_c: pose.power,
        meleeCooldown: pose.meleeCooldown ?? 0,
        specialCooldown: pose.specialCooldown ?? 0,
        melee: pose.meleeTicks > 0,
        combo: pose.comboTicks > 0,
        meleeTicks: pose.meleeTicks ?? 0,
        comboTicks: pose.comboTicks ?? 0,
    });
    if (pose.hitstun) localSwing = null;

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
    // Preserve every turn and tap up to the connection stall threshold.
    if (unconfirmed.length > STALL_MS / TICK_MS) unconfirmed.shift();
    if (changed || inputTick % HEARTBEAT_TICKS === 0) {
        emitJoinerAction(input);
    }
    actions.jump = actions.melee = actions.special = false;
    // Play a tap once, never again when replaying inputs or seeing its echo.
    if (localSwing && --localSwing.ticks <= 0) localSwing = null;
    const swing = predictStep(input, canvas);
    if (swing) localSwing = { sprite: swing, ticks: ATTACK_ACTIVE_TICKS + 2 };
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
    if (localSwing) {
        player_two.applyRemoteVisual(localSwing.sprite, 0);
        return;
    }
    if (pose.sprite === "getHit" && prediction.inHitstun()) return;
    const { x, y } = prediction.velocity;
    const sprite = y < 0 ? "jump" : x < 0 ? "return" : x > 0 ? "run" : "idle";
    player_two.applyRemoteVisual(sprite, pose.frame);
}

function applyGameOverFromState(state) {
    if (matchEnded || gameState.gameOver) return;

    const p1Dead = Number(state.p1 && state.p1.health) <= 0;
    const p2Dead = Number(state.p2 && state.p2.health) <= 0;
    if (!state.gameOver || (!p1Dead && !p2Dead)) return;
    if (typeof state.winner !== "string" || !state.winner) return;

    gameState.fight = false;
    gameState.gameOver = true;
    resetStats();
    matchEnded = true;
    applyPose(player_one, state.p1);
    applyPose(player_two, state.p2);
    document.getElementById("ready").style.display = "none";

    document.querySelector("#log").style.display = "flex";
    document.querySelector("#log_title").textContent = state.winner + " wins!";
    const p1Name = window.PLAYER_ONE_NAME || narrator_title;
    const p2Name = window.PLAYER_TWO_NAME || tyler_title;
    if (state.winner === p1Name) {
        reportMatchResult(p1Name, p2Name, { record: isHost });
    } else {
        reportMatchResult(p2Name, p1Name, { record: isHost });
    }
}

function resetJoinerBuffer() {
    snapshotBuffer.length = 0;
    playbackTime = null;
    unconfirmed.length = 0;
    prediction = null;
    localSwing = null;
    previousInput = null;
    correctionX = correctionY = 0;
    lastReconcileSeq = -1;
}

function emitJoinerAction(action) {
    if (!connectionAlive || !socket || !roomId) return;
    socket.emit("player_action", {
        room: roomId,
        action: { ...action, frame: snapshotBuffer.at(-1)?.seq, sentAt: performance.now() },
    });
}

export function getSocket() {
    return socket;
}

export function getRoomId() {
    return roomId;
}

export function isOnlineConnected() {
    return bothJoined && connectionAlive && !!socket && !matchEnded;
}

export function isMatchEnded() {
    return matchEnded || waitingForResult || gameState.gameOver;
}

// WebSocket disconnect detection can take tens of seconds. Stop the clock
// earlier if snapshots (or the joiner's acknowledgements) stop arriving.
export function canAdvanceOnline(now = performance.now()) {
    if (!isOnlineConnected() || gameState.paused) return true;
    const silence = now - lastProgress;
    if (silence >= DISCONNECT_MS) {
        showDisconnectMessage("Connection lost. No score.");
        socket.disconnect();
        return false;
    }
    const waiting = silence >= STALL_MS;
    if (stalled !== waiting) {
        stalled = waiting;
        resetStats();
        clearInputs();
        previousInput = null;
        document.getElementById("ready").style.display = stalled ? "flex" : "none";
        document.getElementById("ready_title").textContent = "Waiting for connection";
        document.getElementById("fight").style.display = stalled ? "none" : "";
    }
    if (stalled && !isHost && now >= nextRetry) {
        // Let a recovered host drain its outstanding frames even while frozen.
        emitJoinerAction({ seq: ++inputTick, left: false, right: false });
        nextRetry = now + 250;
    }
    if (stalled || waitingForResult) return false;
    updateStats(now);
    return true;
}

export function setPaused(paused) {
    if (waitingForResult || matchEnded) return;
    lastProgress = performance.now();
    stalled = false;
    document.getElementById("fight").style.display = "";
    pendingFrames.length = 0;
    lastFrameTick = simTick;
    frameInterval = SEND_EVERY_TICKS;
    if (bothJoined) resetStats();
    lastInputTime = null;
    gameState.fight = !paused;
    gameState.paused = paused;
    clearInputs();
    document.getElementById("ready").style.display = paused ? "flex" : "none";
    document.getElementById("ready_title").textContent = "Paused";
    document.getElementById("fight").textContent = "Resume";
    if (!paused) document.getElementById("song").play();

    if (isHost && isOnlineConnected()) {
        socket.emit("pause_sync", {
            room: roomId, paused, seq: simTick,
            p1: packPlayer(player_one), p2: packPlayer(player_two),
        });
    }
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
        if (stalled || waitingForResult) socket.disconnect();
        else socket.emit("leave_match", { room: roomId });
        // Give the leave packet a moment to flush before unload.
        setTimeout(finish, 200);
    } else {
        finish();
    }
}

export function initOnline(room, role, narrator, tyler) {
    gameTitle = document.title?.split(" | ")[0] || "Arcade Fight Club!";
    resetStats();
    lastHealth = null;
    roomId = room;
    isHost = role === "host";
    narrator_title = narrator;
    tyler_title = tyler;
    connectionAlive = true;
    matchEnded = false;
    bothJoined = stalled = waitingForResult = false;
    nextRetry = 0;
    clearMatchResult();
    gameState.fight = gameState.paused = gameState.gameOver = false;
    document.getElementById("ready_title").textContent = "Waiting for opponent";
    document.getElementById("fight").style.display = "none";
    simTick = inputTick = lastInput = receivedAt = 0;
    resetJoinerBuffer();
    clearInputs();

    socket = io({
        withCredentials: true,
        transports: ["websocket"],
        upgrade: false,
        reconnection: false,
    });

    socket.on("disconnect", () => {
        if (matchEnded || gameState.gameOver) return;
        clearInputs();
        showDisconnectMessage("Connection lost. No score.");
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
        bothJoined = true;
        document.getElementById("fight").style.display = "";
        setPaused(false);
    });

    socket.on("opponent_left", (data) => {
        endMatchFromPeerLeave(data || {});
    });

    socket.on("opponent_disconnected", () => {
        showDisconnectMessage("Opponent disconnected. No score.");
    });

    socket.on("game_state_update", (state) => {
        if (matchEnded) return;
        if (state.gameOver) {
            if (!isHost || waitingForResult) applyGameOverFromState(state);
        } else if (!isHost && gameState.fight && state.seq > simTick) {
            pushSnapshot(state);
        }
    });

    if (isHost) {
        socket.on("opponent_action", (actionData) => {
            applyRemoteAction(actionData);
        });

        socket.on("pause_request", () => {
            if (isOnlineConnected()) setPaused(gameState.fight);
        });
    } else {
        window.addEventListener("blur", () => {
            if (!gameState.fight || matchEnded) return;
            clearInputs();
            emitJoinerAction({ seq: ++inputTick, left: false, right: false });
        });

        socket.on("pause_sync", (data) => {
            if (!isOnlineConnected()) return;
            // The first host sync can arrive after the joiner's first tap.
            if (data.paused || gameState.paused) resetJoinerBuffer();
            if (data.p1 && data.p2) {
                applyPose(player_one, data.p1);
                applyPose(player_two, data.p2);
                simTick = data.seq;
                if (!data.paused) pushSnapshot({ ...data, t: simTick * TICK_MS, ack: 0 });
            }
            setPaused(data.paused);
        });
    }
}

export function updateOnlineHost() {
    if (!isHost || !isOnlineConnected() || gameState.paused || waitingForResult) return;
    simTick += 1;
    if (simTick - receivedAt >= INPUT_TIMEOUT) clearRemoteInputs();
    const gameOver = player_one.health <= 0 || player_two.health <= 0;
    // Skip old movement instead of filling the WebSocket with poses the
    // joiner hasn't seen yet. Reserve room for immediate damage updates.
    const hit = lastHealth && (player_one.health !== lastHealth[0] || player_two.health !== lastHealth[1]);
    if (!gameOver) {
        if (!hit && simTick - lastFrameTick < frameInterval) return;
        if (pendingFrames.length >= MAX_PENDING_FRAMES + (hit ? 2 : 0)) return;
    }
    lastFrameTick = simTick;
    lastHealth = [player_one.health, player_two.health];
    pendingFrames.push({ seq: simTick, sentAt: performance.now() });

    let winner = null;
    const p1Name = window.PLAYER_ONE_NAME || narrator_title;
    const p2Name = window.PLAYER_TWO_NAME || tyler_title;
    if (player_one.health <= 0) winner = p2Name;
    else if (player_two.health <= 0) winner = p1Name;

    const state = {
        seq: simTick,
        ack: lastInput,
        inputTime: lastInputTime,
        interval: frameInterval,
        heldTicks: lastInput ? simTick - receivedAt - 1 : 0,
        t: simTick * TICK_MS,
        p1: packPlayer(player_one),
        p2: packPlayer(player_two),
        fightActive: gameState.fight,
        gameOver,
        winner,
    };
    // A disconnected host must not post a win for a room the relay closed.
    if (gameOver) {
        waitingForResult = true;
        gameState.fight = false;
        lastProgress = performance.now();
    }
    socket.emit("game_state", { room: roomId, state });
}

export function updateOnlineJoiner(frameMs, steps) {
    if (isHost || matchEnded || !gameState.fight) return;
    const canvas = document.querySelector("canvas");
    if (!snapshotBuffer.length) {
        snapshotBuffer.push({ seq: simTick, t: simTick * TICK_MS, ack: 0,
            p1: packPlayer(player_one), p2: packPlayer(player_two) });
    }
    const newest = snapshotBuffer.at(-1);
    if (newest.seq !== lastReconcileSeq) {
        reconcile(newest, canvas);
    }
    for (let i = 0; i < steps; i++) stepJoiner(canvas);

    const opponent = { ...sampleOpponent(frameMs, newest) };
    if (newest.p1.health < player_one.health) {
        // Show a confirmed hit immediately, including on a slow connection.
        playbackTime = newest.t;
        Object.assign(opponent, newest.p1);
    }
    opponent.y = Math.min(opponent.y, canvas.height - flat_point - player_one.height);
    applyPose(player_one, opponent);
    player_one.health = newest.p1.health;
    player_one.power_c = newest.p1.power;
    drawPrediction(newest.p2, frameMs, canvas);
}
