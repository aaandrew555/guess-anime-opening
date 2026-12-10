import { shuffle } from "./game.js";

export const API_URL = "https://anisongdb.com/api/mal_ids_request";
// Starter pool of MAL IDs until personal lists are connected
export const STARTER_IDS = [20, 1735, 21, 269, 1535, 5114, 1575, 16498, 11757, 11061, 9253, 32281, 31964, 38000, 40748, 44511, 51009, 52991, 52299, 30276, 20583, 21881, 30, 1, 2001, 22535, 22319, 23273, 28851, 10165, 6746, 4224, 5680, 5081, 31043, 31240];

// Convert explicit media references to secure URLs
function mediaUrl(value, base = "https://files.catbox.moe/") {
    if (typeof value !== "string") return null;
    let candidate = value.trim();
    if (candidate.startsWith("//")) candidate = `https:${candidate}`;
    if (/^http:\/\//i.test(candidate)) candidate = candidate.replace(/^http:/i, "https:");
    try {
        if (/^[\w-]+\.(mp3|webm|mp4|ogg|m4a|wav)$/i.test(candidate) && base) {
            const root = new URL(base);
            if (root.protocol !== "https:" || root.username || root.password) return null;
            candidate = new URL(candidate, root.href.endsWith("/") ? root.href : `${root.href}/`).href;
        }
        const url = new URL(candidate);
        return url.protocol === "https:" && !url.username && !url.password ? url.href : null;
    } catch {
        return null;
    }
}

// Identify opening songs
function isOpening(row) {
    return /^(?:1|opening(?:\s+\d+)?|op\s*\d*)$/i.test(String(row?.songType ?? "").trim());
}

// Read the available media fields in preferred playback order
function mediaFields(row) {
    return [row.audio, row.LinkMp3, row.urls?.catbox?.[0], row.MQ, row.mq, row.HQ, row.hq, row.video480, row.video720, row.urls?.catbox?.[480], row.urls?.catbox?.[720], row.LinkVideo];
}

// Extract usable opening records from the API response
export function normalizeSongs(rows, base) {
    if (!Array.isArray(rows)) throw new Error("AnisongDB returned an unexpected response format");
    return rows.flatMap(row => {
        if (!row || typeof row !== "object" || !isOpening(row)) return [];
        const title = [row.animeENName, row.animeJPName].find(v => typeof v === "string" && v.trim())?.trim();
        const sources = [...new Set(mediaFields(row)
            .map(value => mediaUrl(value, base))
            .filter(Boolean))];
        if (!title || !sources.length) return [];
        return [{ title, audio: sources[0], sources, song: typeof row.songName === "string" ? row.songName : "", artist: typeof row.songArtist === "string" ? row.songArtist : "", malId: row.malId ?? row.linked_ids?.myanimelist ?? null, recordingId: row.amqSongId ?? null }];
    });
}

// Classify media references without printing potentially signed URLs
function referenceType(value) {
    if (value == null || value === "") return "missing";
    if (typeof value !== "string") return typeof value;
    const v = value.trim();
    if (/^https:\/\//i.test(v)) return "https";
    if (/^http:\/\//i.test(v)) return "http";
    if (v.startsWith("//")) return "protocol-relative";
    if (/^[\w-]+\.(mp3|webm|mp4|ogg|m4a|wav)$/i.test(v)) return "filename";
    return "other string";
}

// Summarize returned data to identify rejected records
export function describeSongs(rows, songs) {
    const openings = rows.filter(isOpening);
    const mediaTypes = {};
    for (const row of openings) {
        for (const field of mediaFields(row)) {
            const kind = referenceType(field);
            mediaTypes[kind] = (mediaTypes[kind] || 0) + 1;
        }
    }
    return {
        received: rows.length,
        openings: openings.length,
        usable: songs.length,
        distinctAnime: new Set(songs.map(song => song.title.toLowerCase())).size,
        mediaTypes,
        firstRowKeys: Object.keys(rows[0] || {}),
        songTypes: [...new Set(rows.map(row => row?.songType))].slice(0, 12)
    };
}

// Generate questions with distinct anime titles and distinct recordings
export function buildQuestions(songs, count = 5, random = Math.random) {
    const groups = new Map();
    const seenMedia = new Set();
    for (const song of shuffle(songs, random)) {
        const key = song.title.toLowerCase();
        if (groups.has(key) || seenMedia.has(song.audio)) continue;
        groups.set(key, song);
        seenMedia.add(song.audio);
    }
    const pool = [...groups.values()];
    if (pool.length < 4) throw new Error("AnisongDB returned fewer than four distinct openings with usable media links");
    return pool.slice(0, count).map((song, i) => ({
        id: i + 1,
        audio: song.audio,
        sources: song.sources ?? [song.audio],
        answer: song.title,
        options: shuffle([song.title, ...shuffle(pool.filter(s => s.title !== song.title), random).slice(0, 3).map(s => s.title)], random),
        song: song.song,
        artist: song.artist,
        malId: song.malId
    }));
}

// Request openings for a batch of MAL IDs from AnisongDB
export async function fetchSongs(ids = STARTER_IDS, fetcher = fetch, minimum = 4) {
    const response = await fetcher(API_URL, {
        method: "POST",
        headers: { "Accept": "application/json", "Content-Type": "application/json", "X-Client-Id": "anime-op-quiz-coursework" },
        body: JSON.stringify({
            mal_ids: ids,
            ignore_duplicate: false,
            filters: {
                song_types: ["opening"],
                media_links: { require_any: ["audio", "mq", "hq"] }
            }
        }),
        signal: AbortSignal.timeout(15000),
        cache: "no-store"
    });
    if (!response.ok) throw new Error(`AnisongDB returned HTTP ${response.status}`);
    const rows = await response.json();
    const songs = normalizeSongs(rows);
    const diagnostics = describeSongs(rows, songs);
    console.info("AnisongDB diagnostics:", JSON.stringify(diagnostics));
    if (songs.length < minimum) {
        throw new Error(`AnisongDB returned ${diagnostics.received} records, ${diagnostics.openings} openings and ${diagnostics.usable} usable media links. See server terminal for diagnostics`);
    }
    return songs;
}

let cachedSongs;
let expires = 0;
let pending;

// Cache the song pool for five minutes and shuffle each new quiz
export async function fetchQuestions() {
    if (!cachedSongs || Date.now() >= expires) {
        if (!pending) {
            pending = fetchSongs().then(songs => {
                // Validate distinct choices before storing the pool
                buildQuestions(songs);
                cachedSongs = songs;
                expires = Date.now() + 300000;
                return songs;
            }).finally(() => { pending = undefined; });
        }
        await pending;
    }
    return buildQuestions(cachedSongs);
}
