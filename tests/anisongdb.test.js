import test from "node:test";
import assert from "node:assert/strict";
import { API_URL, normalizeSongs, buildQuestions, fetchSongs } from "../lib/anisongdb.js";

const rows = Array.from({ length: 6 }, (_, i) => ({ animeENName: `Anime ${i}`, animeJPName: `JP ${i}`, songType: "Opening 1", songName: `Track ${i}`, songArtist: "Artist", audio: `https://example.com/${i}.mp3` }));

test("filters endings, invalid media and missing titles", () => {
    assert.equal(normalizeSongs([...rows, { ...rows[0], songType: "Ending 1" }, { ...rows[0], audio: "javascript:alert(1)" }, { ...rows[0], animeENName: "", animeJPName: "" }]).length, 6);
});
test("supports LinkMp3 and JP title fallback", () => {
    assert.equal(normalizeSongs([{ ...rows[0], animeENName: "", audio: null, LinkMp3: "https://example.com/song.mp3" }])[0].title, "JP 0");
});
test("generates five questions with four distinct choices", () => {
    const qs = buildQuestions(normalizeSongs(rows));
    assert.equal(qs.length, 5);
    for (const q of qs) {
        assert.equal(new Set(q.options).size, 4);
        assert.ok(q.options.includes(q.answer));
    }
    assert.equal(new Set(qs.map(q => q.answer)).size, 5);
});
test("rejects insufficient distinct anime", () => {
    assert.throws(() => buildQuestions(normalizeSongs([rows[0], rows[0], ...rows.slice(1, 3)])), /fewer than four/);
});
test("uses POST and mal_ids with the correct endpoint", async () => {
    const result = await fetchSongs([20, 21], async (url, opts) => {
        assert.equal(url, API_URL);
        assert.equal(opts.method, "POST");
        assert.deepEqual(JSON.parse(opts.body).mal_ids, [20, 21]);
        return { ok: true, json: async () => rows };
    });
    assert.equal(result.length, 6);
});
test("reports upstream HTTP failures", async () => {
    await assert.rejects(() => fetchSongs([20], async () => ({ ok: false, status: 503 })), /503/);
});
test("rejects malformed responses", () => {
    assert.throws(() => normalizeSongs({ detail: "error" }), /unexpected/);
});
