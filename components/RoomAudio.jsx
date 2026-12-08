"use client";

import { useEffect, useRef, useState } from "react";

// Load MP3, MQ and HQ in order and synchronize playback with the room clock
export default function RoomAudio({ sources, startsAt, clockOffset, started, volume, setVolume, onReady, onUnavailable }) {
    const audio = useRef(null);
    const failed = useRef(new Set());
    const [index, setIndex] = useState(0);
    const [ready, setReady] = useState(false);
    const [blocked, setBlocked] = useState(false);
    const exhausted = index >= sources.length;

    // Ignore duplicate errors from an already rejected media source
    function fail(i) {
        if (failed.current.has(i)) return;
        failed.current.add(i);
        setReady(false);
        onReady(false);
        setBlocked(false);
        setIndex(i + 1);
    }

    // Report exhaustion once and let the database replace the shared opening
    useEffect(() => {
        if (exhausted) onUnavailable();
    }, [exhausted, onUnavailable]);

    // Move on if a source never becomes playable
    useEffect(() => {
        if (ready || exhausted) return;
        const timeout = setTimeout(() => fail(index), 4000);
        return () => clearTimeout(timeout);
    }, [index, ready, exhausted]);

    // Seek to the current shared playback position before starting
    async function play() {
        const player = audio.current;
        if (!player || !ready || !started) return;
        const offset = Math.max(0, (Date.now() + clockOffset - Date.parse(startsAt)) / 1000);
        try {
            if (Number.isFinite(player.duration)) player.currentTime = Math.min(offset, Math.max(0, player.duration - 0.1));
            else player.currentTime = offset;
            await player.play();
            if (audio.current === player) setBlocked(false);
        } catch (error) {
            if (audio.current !== player) return;
            if (error.name === "NotAllowedError") setBlocked(true);
            else if (error.name !== "AbortError") fail(index);
        }
    }

    useEffect(() => {
        if (ready && started) play();
    }, [ready, started, index]);

    useEffect(() => {
        if (audio.current) audio.current.volume = volume;
    }, [volume, index]);

    return (
        <div className="game-audio">
            {!exhausted && <audio key={index} ref={audio} src={sources[index]} preload="auto"
                aria-label="Mystery track audio"
                onCanPlay={() => {
                    if (failed.current.has(index)) return;
                    setReady(true);
                    onReady(true);
                }}
                onError={() => fail(index)} />}
            {exhausted ? <p role="status">Finding another opening...</p> : !ready ? <p role="status">Loading opening...</p> : (
                <p>{started ? "Listen to the opening" : "Opening ready"}</p>
            )}
            {blocked && started && <button className="room-primary" onClick={play}>Play audio</button>}
            <label className="game-volume">
                Volume
                <input type="range" min="0" max="1" step="0.05" value={volume} onChange={event => setVolume(Number(event.target.value))} />
            </label>
        </div>
    );
}
