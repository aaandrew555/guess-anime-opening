import { shuffle } from "./game.js";
import { fetchSongs } from "./anisongdb.js";
import { fetchPopular } from "./mal.js";

// Assign one turn per eligible player before starting another cycle
export function balancedSlots(players, rounds, random = Math.random) {
    const slots = [];
    if (!players.length) return Array(rounds).fill(null);
    while (slots.length < rounds) slots.push(...shuffle(players, random));
    return slots.slice(0, rounds);
}

// Fetch all requested IDs in modest batches, keeping small lists valid
export async function loadSongs(ids, loader = batch => fetchSongs(batch, fetch, 0)) {
    const batches = [];
    for (let i = 0; i < ids.length; i += 100) batches.push(ids.slice(i, i + 100));
    const songs = [];
    for (let i = 0; i < batches.length; i += 3) {
        const results = await Promise.all(batches.slice(i, i + 3).map(loader));
        songs.push(...results.flat());
    }
    return songs;
}

// Keep one recording per anime and do not reuse shared recordings
export function makePool(songs, lists, popularIds, mode, random = Math.random) {
    const popular = new Set(popularIds);
    const seenBy = new Map();
    for (const list of lists) {
        for (const id of new Set(list.anime_ids)) {
            if (!seenBy.has(id)) seenBy.set(id, []);
            seenBy.get(id).push(list.user_id);
        }
    }
    const eligible = shuffle(songs, random).filter(song => Number.isInteger(song.malId) &&
        (popular.has(song.malId) || (mode === "personal" && seenBy.has(song.malId))));
    // Consider personal candidates first so popular-only tracks cannot displace them
    if (mode === "personal") eligible.sort((a, b) => Number(seenBy.has(b.malId)) - Number(seenBy.has(a.malId)));
    // Group alternate encodings of the same recording by shared identifiers
    const parents = eligible.map((_, i) => i);
    function root(i) {
        while (parents[i] !== i) {
            parents[i] = parents[parents[i]];
            i = parents[i];
        }
        return i;
    }
    const fingerprints = new Map();
    const prepared = eligible.map((song, index) => {
        const sources = song.sources?.length ? song.sources : [song.audio].filter(Boolean);
        const keys = sources.map(url => `url:${url}`);
        if (song.recordingId) keys.push(`amq:${song.recordingId}`);
        if (song.song && song.artist) keys.push(`track:${song.song.trim().toLowerCase()}|${song.artist.trim().toLowerCase()}`);
        for (const key of keys) {
            if (fingerprints.has(key)) parents[root(index)] = root(fingerprints.get(key));
            else fingerprints.set(key, index);
        }
        return { song, sources, index };
    });
    // Match anime to unique recordings, allowing alternate openings to resolve collisions
    const groups = new Map();
    const titles = new Map();
    for (const entry of prepared) {
        const { song, sources } = entry;
        if (!sources.length) continue;
        const title = song.title.trim().toLowerCase();
        if (titles.has(title) && titles.get(title) !== song.malId) continue;
        titles.set(title, song.malId);
        if (!groups.has(song.malId)) groups.set(song.malId, []);
        groups.get(song.malId).push({ ...entry, recording: root(entry.index) });
    }
    const assigned = new Map();
    const occupied = new Map();
    for (const anime of groups.keys()) {
        const queue = [anime];
        const visited = new Map([[anime, null]]);
        let found = false;
        for (let cursor = 0; cursor < queue.length && !found; cursor++) {
            const current = queue[cursor];
            for (const entry of groups.get(current)) {
                const next = occupied.get(entry.recording);
                if (next === undefined) {
                    let id = current;
                    let replacement = entry;
                    while (true) {
                        assigned.set(id, replacement);
                        occupied.set(replacement.recording, id);
                        const previous = visited.get(id);
                        if (!previous) break;
                        id = previous.id;
                        replacement = previous.entry;
                    }
                    found = true;
                    break;
                }
                if (!visited.has(next)) {
                    visited.set(next, { id: current, entry });
                    queue.push(next);
                }
            }
        }
    }
    const pool = [...assigned.values()].map(({ song, sources }) => ({
        sources, answer: song.title, song: song.song, artist: song.artist,
        malId: song.malId, seen: seenBy.get(song.malId) || [], popular: popular.has(song.malId)
    }));
    // Generate distinct multiple-choice distractors from the candidate catalogue
    return pool.map((question, index) => {
        const distractors = new Set();
        const count = Math.min(3, pool.length - 1);
        // Sample without replacement in bounded time
        for (let i = 0; i < count; i++) {
            let pick = Math.floor(random() * (pool.length - 1 - i));
            for (const used of [...distractors].sort((a, b) => a - b)) if (pick >= used) pick++;
            distractors.add(pick);
        }
        return { ...question, options: shuffle([question.answer, ...[...distractors].map(i => pool[i >= index ? i + 1 : i].answer)], random) };
    });
}

// Prepare personal and popular candidates before starting the database game
export async function prepareMalPool(room, lists, { ranking = fetchPopular, load = loadSongs, random = Math.random } = {}) {
    const popular = await ranking();
    const eligible = lists.filter(list => list.anime_ids.length);
    const ids = [...new Set([...popular, ...(room.pool_mode === "personal" ? eligible.flatMap(list => list.anime_ids) : [])])];
    const pool = makePool(await load(ids), lists, popular, room.pool_mode, random);
    if (pool.length < room.round_count || (room.answer_mode === "choice" && pool.length < 4)) throw new Error("Not enough distinct playable openings for these settings");
    return { questions: pool, slots: balancedSlots(room.pool_mode === "personal" ? eligible.map(list => list.user_id) : [], room.round_count, random) };
}
