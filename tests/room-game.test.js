import { test } from "node:test";
import assert from "node:assert/strict";
import { buildRoomPool } from "../lib/room-game.js";
import { remainingSeconds } from "../lib/room-clock.js";

// Create a synthetic song pool without requesting third-party media
function mockSongs(count) {
    return Array.from({ length: count }, (_, i) => ({
        title: `Anime ${i + 1}`,
        song: `Opening ${i + 1}`,
        artist: "Demo artist",
        audio: `https://example.com/${i}.mp3`,
        sources: [`https://example.com/${i}.mp3`, `https://example.com/${i}.webm`]
    }));
}

test("shared pool includes requested rounds and spare openings", async () => {
    const pool = await buildRoomPool(5, async () => mockSongs(30));
    assert.equal(pool.length, 17);
    assert.equal(new Set(pool.map(q => q.answer)).size, pool.length);
    for (const q of pool) {
        assert.equal(q.options.length, 4);
        assert.equal(new Set(q.options).size, 4);
        assert.ok(q.options.includes(q.answer));
        assert.match(q.sources[0], /\.mp3$/);
        assert.match(q.sources[1], /\.webm$/);
    }
});

test("shared pool may use fewer spares but never fewer requested rounds", async () => {
    assert.equal((await buildRoomPool(5, async () => mockSongs(6))).length, 6);
    await assert.rejects(() => buildRoomPool(7, async () => mockSongs(6)), /Not enough/);
});

test("invalid room count does not call external API", async () => {
    await assert.rejects(() => buildRoomPool(21, async () => { throw Error("should not fetch"); }), /Invalid round count/);
});

test("clock rounds up and never goes negative", () => {
    const deadline = "2026-12-08T12:00:20Z";
    assert.equal(remainingSeconds(deadline, Date.parse("2026-12-08T12:00:00Z")), 20);
    assert.equal(remainingSeconds(deadline, Date.parse("2026-12-08T12:00:19.900Z")), 1);
    assert.equal(remainingSeconds(deadline, Date.parse("2026-12-08T12:00:20Z")), 0);
    assert.equal(remainingSeconds(deadline, Date.parse("2026-12-08T12:00:21Z")), 0);
});
