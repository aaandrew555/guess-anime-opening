import { fetchSongs, buildQuestions } from "./anisongdb.js";

// Prepare the requested rounds plus spare openings without exposing the pool to players
export async function buildRoomPool(roundCount, load = fetchSongs) {
    if (!Number.isInteger(roundCount) || roundCount < 1 || roundCount > 20)
        throw new Error("Invalid round count");
    const songs = await load();
    const questions = buildQuestions(songs, roundCount + 12);
    if (questions.length < roundCount)
        throw new Error("Not enough distinct openings");
    return questions.map(question => ({
        sources: question.sources?.length ? question.sources : [question.audio],
        options: question.options,
        answer: question.answer,
        song: question.song,
        artist: question.artist
    }));
}
