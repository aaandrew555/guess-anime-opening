import { test } from "node:test";
import assert from "node:assert/strict";
import { fetchWatched, fetchPopular, searchAnime } from "../lib/mal.js";
import { balancedSlots, makePool, loadSongs, prepareMalPool } from "../lib/mal-pool.js";

process.env.MAL_CLIENT_ID = "test-client-id";
const rank = Array.from({ length: 150 }, (_, i) => i + 1000);
const mockSong = (id, name = `Opening ${id}`) => ({ malId: id, title: `Anime ${id}`, song: name,
    artist: "Artist", sources: [`https://example.com/${id}-${encodeURIComponent(name)}.webm`] });
const lists = [{ user_id: "A", anime_ids: [1, 2, 3, 4, 5, 6] }, { user_id: "B", anime_ids: [2, 7] }];

// Verify API requests without contacting MAL
test("imports all completed-list pages and removes duplicate IDs", async () => {
    const requested = [];
    const ids = await fetchWatched("player", async (url, opts) => {
        assert.equal(url.pathname, "/v2/users/player/animelist");
        assert.equal(url.searchParams.get("status"), "completed");
        assert.equal(opts.headers["X-MAL-CLIENT-ID"], "test-client-id");
        requested.push(url.searchParams.get("offset"));
        return { ok: true, json: async () => requested.length === 1 ?
            { data: [{ node: { id: 1 } }, { node: { id: 2 } }], paging: { next: "next" } } :
            { data: [{ node: { id: 2 } }, { node: { id: 3 } }], paging: {} } };
    });
    assert.deepEqual(ids, [1, 2, 3]);
    assert.deepEqual(requested, ["0", "1000"]);
});
test("requests the top 150 by popularity, not rating", async () => {
    assert.deepEqual(await fetchPopular(async url => {
        assert.equal(url.searchParams.get("ranking_type"), "bypopularity");
        assert.equal(url.searchParams.get("limit"), "150");
        return { ok: true, json: async () => ({ data: rank.map(id => ({ node: { id } })) }) };
    }), rank);
});
test("search uses the MAL catalogue and stable IDs", async () => {
    const results = await searchAnime("Bebop", async url => {
        assert.equal(url.pathname, "/v2/anime");
        assert.equal(url.searchParams.get("q"), "Bebop");
        return { ok: true, json: async () => ({ data: [{ node: { id: 1, title: "Cowboy Bebop", alternative_titles: { en: "Cowboy Bebop" } } }] }) };
    });
    assert.equal(results[0].id, 1);
});
test("private list or upstream failure is surfaced, not silently emptied", async () => {
    await assert.rejects(() => fetchWatched("player", async () => ({ ok: false, status: 403 })), /403/);
});
test("round quotas differ by at most one regardless of list size", () => {
    const players = ["A", "B", "C"];
    for (let rounds = 1; rounds <= 20; rounds++) {
        const slots = balancedSlots(players, rounds);
        const counts = players.map(player => slots.filter(id => id === player).length);
        assert.equal(slots.length, rounds);
        assert.ok(Math.max(...counts) - Math.min(...counts) <= 1);
    }
});
test("small provider batches do not require four openings each", async () => {
    const requests = [];
    const songs = await loadSongs(Array.from({ length: 205 }, (_, i) => i + 1), async ids => { requests.push(ids.length); return ids.slice(0, 1).map(id => mockSong(id)); });
    assert.deepEqual(requests, [100, 100, 5]);
    assert.equal(songs.length, 3);
});
test("pool contains no repeated anime or shared recording and resolves alternate opening", () => {
    const shared = mockSong(1, "Shared");
    const sharedOther = { ...mockSong(2, "Shared"), sources: shared.sources };
    const alt = mockSong(1, "Alternate");
    const pool = makePool([shared, sharedOther, alt, ...[3, 4, 5, 1000].map(id => mockSong(id))], lists, rank, "personal", () => .99999);
    assert.equal(pool.length, 6);
    assert.equal(new Set(pool.map(q => q.malId)).size, pool.length);
    assert.equal(new Set(pool.map(q => q.song)).size, pool.length);
    assert.equal(pool.find(q => q.malId === 1).song, "Alternate");
    assert.deepEqual(pool.find(q => q.malId === 2).seen, ["A", "B"]);
    for (const q of pool) assert.equal(new Set(q.options).size, 4);
});
test("personal mode loads all watched IDs and ranked fallback IDs", async () => {
    const result = await prepareMalPool({ pool_mode: "personal", answer_mode: "input", round_count: 5 }, lists, {
        ranking: async () => rank,
        load: async ids => { assert.equal(ids.length, 157); return ids.map(id => mockSong(id)); }
    });
    assert.equal(result.questions.length, 157);
    assert.ok(result.questions.some(q => q.popular && !q.seen.length));
    assert.equal(result.slots.length, 5);
});
test("popular mode excludes non-ranked anime but retains seen metadata", async () => {
    const result = await prepareMalPool({ pool_mode: "popular", answer_mode: "choice", round_count: 5 }, [{ user_id: "A", anime_ids: [1, 1000] }], {
        ranking: async () => rank, load: async ids => { assert.deepEqual(ids, rank); return [...ids, 1].map(id => mockSong(id)); }
    });
    assert.equal(result.questions.length, 150);
    assert.deepEqual(result.slots, [null, null, null, null, null]);
    assert.deepEqual(result.questions.find(q => q.malId === 1000).seen, ["A"]);
});
