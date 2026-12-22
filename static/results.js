import { setMatchResult, matchResult } from "./core.js";

let resultSent = false;
let recordedByHost = false;

function isPlaceholderName(name) {
    return (
        !name ||
        name === "Waiting..." ||
        name === "Host" ||
        name === "Opponent" ||
        name === "You" ||
        name === "BOT"
    );
}

// Writes the local matchResult and optionally posts once to /result.
export async function reportMatchResult(winner, loser, { record = true } = {}) {
    setMatchResult(winner, loser);
    // The joiner also runs the OK button's backup handler after a KO.
    if (!record) recordedByHost = true;
    if (recordedByHost || resultSent) return;
    if (isPlaceholderName(winner) || isPlaceholderName(loser) || winner === loser) return;

    resultSent = true;
    try {
        const res = await fetch("/result", {
            method: "POST",
            credentials: "same-origin",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ winner, loser }),
        });
        if (!res.ok) resultSent = false;
    } catch (_) {
        resultSent = false;
    }
}

export function getMatchResult() {
    return matchResult;
}
