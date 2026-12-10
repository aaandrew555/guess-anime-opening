"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import AnimeGuess from "./AnimeGuess.jsx";
import RoomAudio from "./RoomAudio.jsx";
import { remainingSeconds } from "../lib/room-clock.js";

// Display scores calculated by PostgreSQL rather than by individual clients
function Leaderboard({ players, userId, phase }) {
    const medals = ["🥇", "🥈", "🥉"];
    const medalClasses = ["gold", "silver", "bronze"];
    return (
        <section className="room-card">
            <h2>Leaderboard</h2>
            <ol className="room-list game-leaderboard">
                {players.map((player, index) => (
                    <li key={player.user_id} className="room-row">
                        <span className={`leader-name ${phase === "finished" ? medalClasses[index] || "" : player.correct === true ? "guess-correct" : player.correct === false ? "guess-wrong" : ""}`}>
                            {phase === "finished" && index < 3 ? medals[index] : `${index + 1}.`} {player.username}{player.user_id === userId ? " (You)" : ""}
                            {phase === "reveal" && player.seen && <span className="seen-label">SEEN</span>}
                            {phase === "reveal" && player.correct === true && <span aria-label="Correct"> ✓</span>}
                            {phase === "reveal" && player.correct === false && <span aria-label="Incorrect"> ✗</span>}
                        </span>
                        <strong>{player.score} pts</strong>
                    </li>
                ))}
            </ol>
        </section>
    );
}

// Render a single round and send player actions with the exact game and candidate IDs
function Round({ game, room, playerCount, client, clockOffset, refresh, serverTimestamp, volume, setVolume, userId }) {
    const [now, setNow] = useState(null);
    const [mediaReady, setMediaReady] = useState(false);
    const [pending, setPending] = useState(false);
    const [error, setError] = useState("");
    const [failed, setFailed] = useState(false);
    const [submitted, setSubmitted] = useState(null);
    const actionPending = useRef(false);
    const reported = useRef(false);
    const feedbackPlayed = useRef(false);
    const serverNow = now === null ? Date.parse(serverTimestamp) : now + clockOffset;
    const countdown = remainingSeconds(game.starts_at, serverNow);
    const remaining = remainingSeconds(game.deadline, serverNow);
    const guessing = game.phase === "guess";
    const started = countdown === 0;
    const choice = game.choice ?? submitted;
    const correct = game.leaderboard.find(player => player.user_id === userId)?.correct;
    const locked = !started || !remaining || !mediaReady || failed || pending || !!choice;

    // Play a short original feedback sound once per revealed answer
    useEffect(() => {
        if (game.phase !== "reveal" || feedbackPlayed.current || typeof correct !== "boolean") return;
        feedbackPlayed.current = true;
        const sound = new Audio(correct ? "/audio/correct.wav" : "/audio/wrong.wav");
        sound.volume = volume;
        sound.play().catch(() => {});
    }, [game.phase, correct, volume]);

    // Update the visible countdown independently of the network
    useEffect(() => {
        const timer = setInterval(() => setNow(Date.now()), 200);
        return () => clearInterval(timer);
    }, []);

    // Submit actions without trusting client time or a client-calculated score
    const send = useCallback(async (action, selected = null) => {
        if (actionPending.current) return;
        actionPending.current = true;
        setPending(true);
        setError("");
        try {
            const { data: accepted, error: failure } = await client.rpc("quiz_game_action", {
                p_room_id: room.id, p_action: action, p_game_id: game.game_id,
                p_candidate: game.candidate, p_choice: selected
            });
            if (failure) throw failure;
            if (action === "guess" && accepted) setSubmitted(selected);
            await refresh();
        } catch (failure) {
            setError(failure.message || "Could not update the game");
            if (action === "unavailable") reported.current = false;
        } finally {
            actionPending.current = false;
            setPending(false);
        }
    }, [client, room.id, game.game_id, game.candidate, refresh]);

    // Report failed playback only after all media sources have failed
    const unavailable = useCallback(() => {
        setFailed(true);
    }, []);

    useEffect(() => {
        if (!failed || reported.current || pending || choice || !guessing || error) return;
        reported.current = true;
        send("unavailable");
    }, [failed, pending, choice, guessing, error, send]);

    return (
        <section className="room-card game-round">
            <div className="room-row">
                <h2>Round {game.round} / {game.total}</h2>
                <strong className="game-timer">{guessing && !started ? countdown : remaining}s</strong>
            </div>
            <progress className="game-progress" max={game.total} value={game.completed} aria-label="Completed rounds" />
            {guessing ? (
                <>
                    <h3>{!started ? "Get ready" : remaining ? "Guess the anime" : "Time is up"}</h3>
                    {remaining > 0 && <RoomAudio sources={game.question.sources} startsAt={game.starts_at}
                        clockOffset={clockOffset} started={started} volume={volume} setVolume={setVolume} onReady={setMediaReady} onUnavailable={unavailable} />}
                    {game.answer_mode === "input" ? <AnimeGuess disabled={locked} choice={choice} onGuess={selected => send("guess", selected)} /> : <div className="game-options">
                        {game.question.options.map(option => (
                            <button key={option} className={`game-option ${choice === option ? "selected" : ""}`}
                                disabled={locked}
                                onClick={() => send("guess", option)}>{option}</button>
                        ))}
                    </div>}
                    <p className="room-muted" role="status">{choice ? "Answer submitted. Waiting for the reveal." : `${game.answered}/${playerCount} players answered`}</p>
                    {failed && error && <button className="room-secondary" disabled={pending} onClick={() => send("unavailable")}>Retry opening replacement</button>}
                </>
            ) : (
                <div className="game-reveal" aria-live="polite">
                    <p className="room-muted">Correct answer</p>
                    <h3>{game.question.answer}</h3>
                    <p>{game.question.song}{game.question.artist ? ` — ${game.question.artist}` : ""}</p>
                    <p className={correct === true ? "game-correct" : correct === false ? "guess-wrong" : "room-muted"}>
                        {correct === true ? "Correct! +1 point" : correct === false ? "Incorrect answer" : "No answer submitted"}
                    </p>
                    <p className="room-muted">{game.completed === game.total ? "Final results" : "Next opening"} in {remaining}s</p>
                </div>
            )}
            {error && <p className="room-error" role="alert">{error}</p>}
        </section>
    );
}

// Switch between timed gameplay, answer reveals and final results
export default function GameBoard({ snapshot, userId, client, clockOffset, refresh, onLeave, onClose, busy, roomError }) {
    const { room, game, players } = snapshot;
    const isHost = room.host_id === userId;
    const [volume, setVolume] = useState(0.7);
    const [resetting, setResetting] = useState(false);
    const [error, setError] = useState("");

    const winners = game?.leaderboard.filter(player => player.score === game.leaderboard[0]?.score) ?? [];

    // Return the entire room to its lobby and clear old rounds
    async function reset() {
        if (!game || resetting) return;
        if (game.phase !== "finished" && !window.confirm("End this game and return everyone to the lobby?")) return;
        setResetting(true);
        setError("");
        try {
            const { error: failure } = await client.rpc("quiz_game_action", {
                p_room_id: room.id, p_action: "reset", p_game_id: game.game_id
            });
            if (failure) throw failure;
            await refresh();
        } catch (failure) {
            setError(failure.message || "Could not return to the lobby");
        } finally {
            setResetting(false);
        }
    }

    return (
        <main className="rooms-page">
            <header className="rooms-heading">
                <Link href="/rooms">← All rooms</Link>
                <h1>Multiplayer quiz</h1>
                <p>Room {room.code}</p>
            </header>
            {!game ? <p role="status">Loading game...</p> : (
                <>
                    {game.phase === "finished" ? (
                        <section className="room-card game-reveal">
                            <h2>Game finished</h2>
                            <p>{game.completed} of {game.total} rounds completed</p>
                            {game.completed < game.total && <p>Not enough playable openings remained. Scores from completed rounds are preserved.</p>}
                            {winners.length > 0 && (
                                <h3>{winners.map(player => player.username).join(", ")} {winners.length > 1 ? "tie for first!" : "wins!"}</h3>
                            )}
                        </section>
                    ) : <Round key={`${game.game_id}-${game.candidate}`} game={game} room={room} playerCount={players.length}
                        client={client} clockOffset={clockOffset} refresh={refresh}
                        serverTimestamp={snapshot.server_now} volume={volume} setVolume={setVolume} userId={userId} />}
                    <Leaderboard players={game.leaderboard} userId={userId} phase={game.phase} />
                </>
            )}
            {(error || roomError) && <p className="room-error" role="alert">{error || roomError}</p>}
            <section className="room-card">
                {isHost && game && <button className="room-primary" disabled={busy || resetting} onClick={reset}>
                    {game.phase === "finished" ? "Return to lobby" : "End game"}
                </button>}
                <div className="room-row">
                    <button className="room-secondary" disabled={busy || resetting} onClick={() => {
                        if (window.confirm("Leave this room?")) onLeave();
                    }}>Leave room</button>
                    {isHost && <button className="room-danger" disabled={busy || resetting} onClick={() => {
                        if (window.confirm("Close this room for everyone?")) onClose();
                    }}>Close room</button>}
                </div>
            </section>
        </main>
    );
}
