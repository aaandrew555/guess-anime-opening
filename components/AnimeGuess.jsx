"use client";

import { useEffect, useRef, useState } from "react";

// Search the MAL catalogue and submit a stable MAL anime ID
export default function AnimeGuess({ disabled, choice, onGuess }) {
    const [query, setQuery] = useState("");
    const [results, setResults] = useState([]);
    const [selected, setSelected] = useState(null);
    const [active, setActive] = useState(-1);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState("");
    const [open, setOpen] = useState(false);
    const container = useRef(null);
    const locked = disabled || !!choice;

    // Debounce searches and cancel stale requests as the player types
    useEffect(() => {
        setResults([]);
        setActive(-1);
        setError("");
        if (locked || selected || query.trim().length < 3) { setLoading(false); return; }
        const controller = new AbortController();
        setLoading(true);
        const timer = setTimeout(async () => {
            try {
                const response = await fetch(`/api/mal/search?q=${encodeURIComponent(query.trim())}`, { signal: controller.signal });
                const data = await response.json();
                if (!response.ok) throw new Error(data.error || "Anime search failed");
                if (!controller.signal.aborted) setResults(data.results);
            } catch (failure) {
                if (!controller.signal.aborted) setError(failure.message);
            } finally {
                if (!controller.signal.aborted) setLoading(false);
            }
        }, 350);
        return () => { clearTimeout(timer); controller.abort(); };
    }, [query, locked, selected]);

    function select(anime) {
        setSelected(anime);
        setQuery(anime.english || anime.title);
        setOpen(false);
    }

    // Support arrow keys, Enter and Escape in the dropdown
    function keyDown(event) {
        if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            setOpen(true);
            if (results.length) setActive(index => event.key === "ArrowDown" ? (index + 1) % results.length : (index <= 0 ? results.length - 1 : index - 1));
        } else if (event.key === "Escape") {
            setOpen(false);
        } else if (event.key === "Enter" && open && results[active >= 0 ? active : 0]) {
            event.preventDefault();
            select(results[active >= 0 ? active : 0]);
        }
    }

    return (
        <form className="anime-guess room-form" onSubmit={event => {
            event.preventDefault();
            if (!locked && selected) onGuess(String(selected.id));
        }} ref={container} onBlur={event => { if (!container.current?.contains(event.relatedTarget)) setOpen(false); }}>
            <label htmlFor="anime-search">Anime title</label>
            <input id="anime-search" role="combobox" aria-autocomplete="list" aria-expanded={open && results.length > 0}
                aria-controls="anime-results" aria-activedescendant={open && results[active] ? `anime-result-${results[active].id}` : undefined}
                value={query} disabled={locked} placeholder="Type at least 3 characters..." autoComplete="off" maxLength={100}
                onFocus={() => setOpen(true)} onKeyDown={keyDown} onChange={event => {
                    setQuery(event.target.value); setSelected(null); setOpen(true);
                }} />
            <ul id="anime-results" role="listbox" className="anime-results" hidden={!open || locked || !results.length}>
                {results.map((anime, index) => (
                    <li key={anime.id} id={`anime-result-${anime.id}`} role="option" aria-selected={active === index}
                        className={active === index ? "active" : ""} onMouseDown={event => event.preventDefault()} onClick={() => select(anime)}>
                        {anime.english || anime.title}
                        {anime.english && anime.english !== anime.title && <small>{anime.title}</small>}
                    </li>
                ))}
            </ul>
            {open && !locked && loading && <p className="room-muted" role="status">Searching MAL...</p>}
            {open && !locked && !loading && query.trim().length >= 3 && !selected && !results.length && !error && <p className="room-muted">No matching anime found.</p>}
            {!locked && error && <p className="room-error" role="alert">{error}</p>}
            <button type="submit" className="room-primary" disabled={locked || !selected}>{choice ? "Answer submitted" : "Submit guess"}</button>
        </form>
    );
}
