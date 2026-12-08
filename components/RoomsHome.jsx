"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { createClient } from "../lib/supabase/client.js";

// Create a private room or join a friend's room
export default function RoomsHome({ rooms, loadError }) {
    const router = useRouter();
    const [code, setCode] = useState("");
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");

    async function enterRoom(join) {
        setBusy(true);
        setError("");
        try {
            const client = createClient();
            const result = join
                ? await client.rpc("quiz_join_room", { p_code: code.trim().toUpperCase() })
                : await client.rpc("quiz_create_room");
            if (result.error) throw result.error;
            if (!result.data) throw new Error("No room returned");
            router.push(`/rooms/${result.data}`);
        } catch (failure) {
            setError(failure.message || "Could not enter the room");
            setBusy(false);
        }
    }

    return (
        <main className="rooms-page">
            <header className="rooms-heading">
                <h1>Multiplayer</h1>
                <p>Invite friends and get ready for an anime opening quiz.</p>
            </header>
            <div className="rooms-grid">
                <section className="room-card">
                    <h2>Create a room</h2>
                    <p>Host a private lobby for up to eight players.</p>
                    <button className="room-primary" disabled={busy} onClick={() => enterRoom(false)}>Create room</button>
                </section>
                <section className="room-card">
                    <h2>Join a room</h2>
                    <form className="room-form" onSubmit={event => { event.preventDefault(); enterRoom(true); }}>
                        <label htmlFor="room-code">Room code</label>
                        <input id="room-code" value={code} onChange={event => setCode(event.target.value.toUpperCase())}
                            required pattern="[A-Fa-f0-9]{10}" maxLength={10} placeholder="A1B2C3D4E5" autoComplete="off" />
                        <button className="room-primary" disabled={busy} type="submit">Join room</button>
                    </form>
                </section>
            </div>
            {error && <p className="room-error" role="alert">{error}</p>}
            {busy && <p role="status">Opening room...</p>}
            <section className="room-card">
                <div className="room-row"><h2>My rooms</h2><button className="room-secondary" onClick={() => router.refresh()}>Refresh</button></div>
                {loadError ? <p className="room-error">Could not load rooms. Check the SQL setup.</p> : rooms.length === 0 ? <p>No joined rooms yet.</p> : (
                    <ul className="room-list">
                        {rooms.map(room => <li key={room.id}><Link href={`/rooms/${room.id}`}>{room.code} · {room.status}</Link></li>)}
                    </ul>
                )}
            </section>
            <Link href="/">Back to single-player quiz</Link>
        </main>
    );
}
