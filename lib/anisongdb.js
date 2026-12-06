import { shuffle } from "./game.js";

export const API_URL = "https://anisongdb.com/api/mal_ids_request";
// Starter pool of MAL IDs until personal lists are connected
export const STARTER_IDS = [20, 1735, 21, 269, 1535, 5114, 1575, 16498, 11757, 11061, 9253, 32281, 31964, 38000, 40748, 44511, 51009, 52991, 52299, 30276, 20583, 21881, 30, 1, 2001, 22535, 22319, 23273, 28851, 10165, 6746, 4224, 5680, 5081, 31043, 31240];

// Accept complete HTTPS media URLs returned by the provider
function mediaUrl(value) {
    if (typeof value !== "string") return null;
    try {
        const url = new URL(value.trim());
        return url.protocol === "https:" && !url.username && !url.password ? url.href : null;
    } catch {
        return null;
    }
}

// Extract usable opening records from the API response
export function normalizeSongs(rows) {
    if (!Array.isArray(rows)) throw new Error("AnisongDB returned an unexpected response format");
    return rows.flatMap(row => {
        if (!row || typeof row !== "object") return [];
        if (!(row.songType === 1 || /^opening(?:\s|$)/i.test(String(row.songType)))) return [];
        const title = [row.animeENName, row.animeJPName].find(v => typeof v === "string" && v.trim())?.trim();
        const audio = [row.audio, row.LinkMp3, row.urls?.catbox?.[0], row.MQ, row.HQ, row.video480, row.video720, row.LinkVideo].map(mediaUrl).find(Boolean);
        if (!title || !audio) return [];
        return [{ title, audio, song: typeof row.songName === "string" ? row.songName : "", artist: typeof row.songArtist === "string" ? row.songArtist : "", malId: row.malId ?? row.linked_ids?.myanimelist ?? null }];
    });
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
        answer: song.title,
        options: shuffle([song.title, ...shuffle(pool.filter(s => s.title !== song.title), random).slice(0, 3).map(s => s.title)], random),
        song: song.song,
        artist: song.artist,
        malId: song.malId
    }));
}

// Request openings for a batch of MAL IDs from AnisongDB
export async function fetchSongs(ids = STARTER_IDS, fetcher = fetch) {
    const response = await fetcher(API_URL, {
        method: "POST",
        headers: { "Accept": "application/json", "Content-Type": "application/json", "X-Client-Id": "anime-op-quiz-coursework" },
        body: JSON.stringify({ mal_ids: ids, ignore_duplicate: false }),
        signal: AbortSignal.timeout(15000),
        cache: "no-store"
    });
    if (!response.ok) throw new Error(`AnisongDB returned HTTP ${response.status}`);
    return normalizeSongs(await response.json());
}

let cachedSongs;
let expires = 0;
let pending;

// Cache the song pool for five minutes and shuffle each new quiz
export async function fetchQuestions() {
    if (!cachedSongs || Date.now() >= expires) {
        if (!pending) {
            pending = fetchSongs().then(songs => {
                if (songs.length < 4) throw new Error("AnisongDB returned too few usable media links");
                cachedSongs = songs;
                expires = Date.now() + 300000;
                return songs;
            }).finally(() => { pending = undefined; });
        }
        await pending;
    }
    return buildQuestions(cachedSongs);
}
