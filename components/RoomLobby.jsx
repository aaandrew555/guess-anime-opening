"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import GameBoard from "./GameBoard.jsx";
import { createClient } from "../lib/supabase/client.js";

// Edit host-controlled quiz settings separately from the live player list
function RoomSettings({ room, isHost, busy, onSave }) {
    const [roundCount, setRoundCount] = useState(room.round_count);
    const [guessSeconds, setGuessSeconds] = useState(room.guess_seconds);
    const [poolMode, setPoolMode] = useState(room.pool_mode || "personal");
    const [answerMode, setAnswerMode] = useState(room.answer_mode || "input");

    return (
        <section className="room-card">
            <h2>Game settings</h2>
            <form className="room-form" onSubmit={event => {
                event.preventDefault();
                onSave({ p_round_count: Number(roundCount), p_guess_seconds: Number(guessSeconds), p_pool_mode: poolMode, p_answer_mode: answerMode });
            }}>
                <label htmlFor="round-count">Rounds</label>
                <input id="round-count" type="number" min="1" max="20" required value={roundCount}
                    disabled={!isHost || busy} onChange={event => setRoundCount(event.target.value)} />
                <label htmlFor="guess-seconds">Guessing time (seconds)</label>
                <input id="guess-seconds" type="number" min="5" max="60" required value={guessSeconds}
                    disabled={!isHost || busy} onChange={event => setGuessSeconds(event.target.value)} />
                <label htmlFor="pool-mode">Anime pool</label>
                <select id="pool-mode" value={poolMode} disabled={!isHost || busy} onChange={event => setPoolMode(event.target.value)}>
                    <option value="personal">Personal lists</option>
                    <option value="popular">Popular (MAL top 150)</option>
                </select>
                <label htmlFor="answer-mode">Answer mode</label>
                <select id="answer-mode" value={answerMode} disabled={!isHost || busy} onChange={event => setAnswerMode(event.target.value)}>
                    <option value="input">Search and type</option>
                    <option value="choice">Four choices</option>
                </select>
                {isHost && <button className="room-primary" disabled={busy} type="submit">Save settings</button>}
                <p className="room-muted">Saving settings resets everyone's readiness. Personal mode uses popular openings only when personal candidates are exhausted.</p>
            </form>
        </section>
    );
}

// Display a shared room and subscribe to database updates
export default function RoomLobby({ initial, userId }) {
    const router = useRouter();
    const roomId = initial.room.id;
    const [client] = useState(() => createClient());
    const [snapshot, setSnapshot] = useState(initial);
    const [connection, setConnection] = useState("Connecting");
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");
    const [syncError, setSyncError] = useState("");
    const [copyStatus, setCopyStatus] = useState("");
    const [clockOffset, setClockOffset] = useState(0);
    const requestId = useRef(0);
    const refreshing = useRef(false);
    const active = useRef(false);
    const actionPending = useRef(false);

    // Refresh the authoritative snapshot and discard stale responses
    const refresh = useCallback(async () => {
        if (refreshing.current) return;
        refreshing.current = true;
        const request = ++requestId.current;
        const started = Date.now();
        try {
            const { data, error: failure } = await client.rpc("quiz_game_snapshot", { p_room_id: roomId });
            if (!active.current || request !== requestId.current) return;
            if (failure) throw failure;
            setSnapshot(data);
            if (data?.server_now) setClockOffset(Date.parse(data.server_now) - (started + Date.now()) / 2);
            setSyncError("");
        } catch {
            if (active.current && request === requestId.current)
                setSyncError("Could not refresh the room. Retrying automatically.");
        } finally {
            refreshing.current = false;
        }
    }, [client, roomId]);

    // Realtime updates and polling for reconnects, deletions and profile changes
    useEffect(() => {
        active.current = true;
        const channel = client.channel(`quiz-room-${roomId}`)
            .on("postgres_changes", {
                event: "UPDATE", schema: "public", table: "rooms", filter: `id=eq.${roomId}`
            }, refresh)
            .subscribe(status => {
                if (!active.current) return;
                setConnection(status === "SUBSCRIBED" ? "Live updates" : "Refreshing periodically");
                if (status === "SUBSCRIBED") refresh();
            });
        refresh();
        const timer = setInterval(refresh, 1500);
        return () => {
            active.current = false;
            requestId.current += 1;
            clearInterval(timer);
            client.removeChannel(channel);
        };
    }, [client, roomId, refresh]);

    // Perform an authorized database action and refresh the room
    async function act(action, args = {}) {
        if (actionPending.current) return;
        actionPending.current = true;
        setBusy(true);
        setError("");
        try {
            const { error: failure } = await client.rpc(action === "settings" ? "quiz_room_settings" : "quiz_room_action", {
                p_room_id: roomId,
                ...(action === "settings" ? {} : { p_action: action }),
                ...args
            });
            if (failure) throw failure;
            if (action === "leave" || action === "close") {
                router.replace("/rooms");
                router.refresh();
            } else {
                await refresh();
            }
        } catch (failure) {
            setError(failure.message || "Could not update the room");
        } finally {
            actionPending.current = false;
            setBusy(false);
        }
    }

    // Ask the trusted backend to generate and start a shared quiz
    async function startGame() {
        if (actionPending.current) return;
        actionPending.current = true;
        setBusy(true);
        setError("");
        try {
            const response = await fetch(`/api/rooms/${roomId}/start`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: "{}"
            });
            const result = await response.json();
            if (!response.ok) throw new Error(result.error || "Could not start the game");
            await refresh();
        } catch (failure) {
            setError(failure.message || "Could not start the game");
        } finally {
            actionPending.current = false;
            setBusy(false);
        }
    }

    // Copy the room code if clipboard access is available
    async function copyCode() {
        try {
            await navigator.clipboard.writeText(snapshot.room.code);
            setCopyStatus("Copied!");
        } catch {
            setCopyStatus("Select and copy the code manually.");
        }
    }

    if (!snapshot) {
        return (
            <main className="rooms-page">
                <section className="room-card">
                    <h1>Room closed or unavailable</h1>
                    <p>You are no longer a member of this room.</p>
                    <Link href="/rooms">Back to rooms</Link>
                </section>
            </main>
        );
    }

    const { room, players } = snapshot;
    const isHost = room.host_id === userId;
    const me = players.find(player => player.user_id === userId);
    const readyCount = players.filter(player => player.ready).length;
    const allReady = players.length >= 2 && readyCount === players.length;
    const waiting = room.status === "waiting";

    if (!waiting) {
        return <GameBoard key={snapshot.game?.game_id || room.id}
            snapshot={snapshot} userId={userId} client={client} clockOffset={clockOffset}
            refresh={refresh} onLeave={() => act("leave")} onClose={() => act("close")}
            busy={busy} roomError={error || syncError} />;
    }

    return (
        <main className="rooms-page">
            <header className="rooms-heading">
                <Link href="/rooms">← All rooms</Link>
                <div className="room-row">
                    <h1>Game lobby</h1>
                    <span className="room-tag">{connection}</span>
                </div>
                <p>Share the code with your friends to invite them.</p>
            </header>
            <section className="room-card room-invite">
                <p className="room-muted">ROOM CODE</p>
                <strong className="room-code">{room.code}</strong>
                <button className="room-secondary" onClick={copyCode}>Copy code</button>
                {copyStatus && <p role="status">{copyStatus}</p>}
            </section>
            <div className="rooms-grid">
                <section className="room-card">
                    <div className="room-row"><h2>Players ({players.length}/8)</h2><span className="room-muted">{readyCount} ready</span></div>
                    <ul className="room-list" aria-label="Room players">
                        {players.map(player => (
                            <li className="room-player" key={player.user_id}>
                                <div className="room-player-name">
                                    <strong>{player.username}</strong>
                                    <small>{player.mal_count ? `${player.mal_count} watched · ` : "No MAL list · "}{player.user_id === room.host_id ? "Host" : "Player"}{player.user_id === userId ? " · You" : ""}</small>
                                </div>
                                <span className={player.ready ? "room-ready" : "room-muted"}>{player.ready ? "Ready" : "Not ready"}</span>
                            </li>
                        ))}
                    </ul>
                    <button className="room-primary" disabled={busy || !waiting || !me} onClick={() => act("ready", { p_ready: !me.ready })}>
                        {me?.ready ? "Not ready" : "I'm ready"}
                    </button>
                </section>
                <RoomSettings key={`${room.round_count}-${room.guess_seconds}-${room.pool_mode}-${room.answer_mode}-${isHost}`} room={room}
                    isHost={isHost && waiting} busy={busy} onSave={settings => act("settings", settings)} />
            </div>
            {syncError && <p className="room-error" role="status">{syncError}</p>}
            {error && <p className="room-error" role="alert">{error}</p>}
            <section className="room-card">
                <h2>{allReady ? "Everyone is ready" : "Waiting for players"}</h2>
                <p className="room-muted">At least two players must be ready before starting.</p>
                {isHost && <button className="room-primary" disabled={busy || !allReady} onClick={startGame}>
                    {busy ? "Loading anime pool..." : "Start game"}
                </button>}
                <div className="room-row">
                    <button className="room-secondary" disabled={busy || !waiting} onClick={() => act("leave")}>Leave room</button>
                    {isHost && <button className="room-danger" disabled={busy || !waiting} onClick={() => {
                        if (window.confirm("Close this room for everyone?")) act("close");
                    }}>Close room</button>}
                </div>
            </section>
        </main>
    );
}
