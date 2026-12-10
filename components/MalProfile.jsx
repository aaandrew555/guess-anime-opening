"use client";

import { useState } from "react";

// Import a public MAL list without requiring a second login
export default function MalProfile({ initial }) {
    const [list, setList] = useState(initial);
    const [username, setUsername] = useState(initial?.username || "");
    const [busy, setBusy] = useState(false);
    const [message, setMessage] = useState("");
    const [error, setError] = useState("");

    async function update(unlink = false) {
        setBusy(true);
        setError("");
        setMessage("");
        try {
            const response = await fetch("/api/mal/list", {
                method: "POST", headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ username: username.trim(), unlink })
            });
            const data = await response.json();
            if (!response.ok) throw new Error(data.error || "MAL import failed");
            setList(data.list);
            if (unlink) setUsername("");
            setMessage(unlink ? "MAL unlinked" : "Watched anime imported successfully");
        } catch (failure) {
            setError(failure.message);
        } finally {
            setBusy(false);
        }
    }

    return (
        <section className="account-card">
            <h2>MyAnimeList</h2>
            <p className="account-muted">Link a public MAL username to import your Completed anime. Room members will see whether you have watched an anime when its answer is revealed.</p>
            {list && <p>Linked: <strong>{list.username}</strong> · {list.count} completed anime</p>}
            {list && <p className="account-muted">Last synced: {new Date(list.synced_at).toLocaleString()}</p>}
            <form className="account-form" onSubmit={event => { event.preventDefault(); update(); }}>
                <label htmlFor="mal-username">MAL username</label>
                <input id="mal-username" value={username} onChange={event => setUsername(event.target.value)} maxLength={32} required disabled={busy} />
                <button className="account-primary" disabled={busy}>{busy ? "Importing..." : list ? "Link / refresh list" : "Link MAL"}</button>
                {list && <button type="button" className="account-primary" disabled={busy} onClick={() => update(true)}>Unlink MAL</button>}
            </form>
            {error && <p className="account-alert account-error" role="alert">{error}</p>}
            {message && <p className="account-alert" role="status">{message}</p>}
        </section>
    );
}
