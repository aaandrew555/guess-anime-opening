"use client";

import { useRef, useState, useEffect } from "react";
import { demoQuestions } from "../lib/questions.js";
import { pointsFor } from "../lib/game.js";

const secondary = "rounded-xl border border-zinc-700 px-4 py-2 text-sm font-medium hover:bg-zinc-800 disabled:opacity-50";
const primary = "rounded-xl bg-violet-600 px-4 py-3 font-semibold hover:bg-violet-500 disabled:opacity-40";

// Render the quiz and manage the current round
export default function Home() {
    const [questions, setQuestions] = useState([]);
    const [mode, setMode] = useState("");
    const [round, setRound] = useState(0);
    const [score, setScore] = useState(0);
    const [guess, setGuess] = useState(null);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState("");
    const [mediaError, setMediaError] = useState(false);
    const [session, setSession] = useState(0);
    const [sourceIndex, setSourceIndex] = useState(0);
    const [replacingTrack, setReplacingTrack] = useState(false);
    const [trackAttempt, setTrackAttempt] = useState(0);
    const audio = useRef(null);
    const current = questions[round];
    const sources = current?.sources ?? [current?.audio].filter(Boolean);

    // Reset media state when changing questions
    useEffect(() => {
        setSourceIndex(0);
        setMediaError(false);
    }, [session, round, current?.audio]);
    const finished = questions.length > 0 && round >= questions.length;

    // Reset progress when a new game begins
    function startGame(items, source) {
        audio.current?.pause();
        setQuestions(items);
        setMode(source);
        setRound(0);
        setScore(0);
        setGuess(null);
        setMediaError(false);
        setError("");
        setSession(n => n + 1);
    }

    // Load anime questions from our backend
    async function loadQuiz() {
        setLoading(true);
        setError("");
        audio.current?.pause();
        try {
            const response = await fetch("/api/questions", { cache: "no-store" });
            const data = await response.json();
            if (!response.ok) throw new Error(data.error || "Quiz request failed");
            if (!data.questions?.length) throw new Error("No questions received");
            startGame(data.questions, "AnisongDB");
        } catch (err) {
            setError(err.message);
        } finally {
            setLoading(false);
        }
    }

    // Record one answer and stop playback
    function answer(option) {
        if (guess !== null) return;
        audio.current?.pause();
        setGuess(option);
        setScore(n => n + pointsFor(current, option));
    }

    // Move to the next question without awarding extra points
    function nextRound() {
        audio.current?.pause();
        setGuess(null);
        setMediaError(false);
        setRound(n => n + 1);
    }

    // Try the next source or replace the opening
    function handleMediaError() {
        if (replacingTrack) return;

        if (sourceIndex + 1 < sources.length) {
            setSourceIndex(sourceIndex + 1);
        } else {
            replaceOpening();
        }
    }

    // Replace the current opening without affecting the score
    async function replaceOpening() {
        setReplacingTrack(true);
        setMediaError(false);

        try {
            const response = await fetch("/api/questions", {
                cache: "no-store"
            });

            if (!response.ok)
                throw new Error("Could not retrieve replacement openings");

            const data = await response.json();

            // Avoid openings already included in the quiz
            const replacement = data.questions.find(question =>
                !questions.some(existing =>
                    existing.answer === question.answer ||
                    existing.audio === question.audio
                )
            );

            if (!replacement)
                throw new Error("No replacement openings available");

            // Replace the opening while preserving its original ID
            setQuestions(previous =>
                previous.map((question, index) =>
                    index === round
                        ? { ...replacement, id: question.id }
                        : question
                )
            );

            setSourceIndex(0);
            setTrackAttempt(previous => previous + 1);
        } catch (error) {
            console.error("Opening replacement failed:", error);
            setMediaError(true);
        } finally {
            setReplacingTrack(false);
        }
    }

    return (
        <main className="mx-auto min-h-screen max-w-3xl px-5 py-10 sm:px-8 sm:py-16">
            <header className="mb-10 flex flex-wrap items-center justify-between gap-4">
                <div className="flex items-center gap-3">
                    <span aria-hidden="true" className="grid size-12 place-items-center rounded-xl bg-violet-600 text-2xl">♫</span>
                    <div><p className="font-bold">Anime OP Quiz</p><p className="text-sm text-zinc-400">Listen. Guess. Repeat.</p></div>
                </div>
                <span className="rounded-full border border-zinc-700 px-3 py-1 text-xs text-zinc-300">{mode || "Prototype v0.3"}</span>
            </header>
            <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">Guess the opening</h1>
            <p className="mt-2 text-zinc-400">Listen to the music and choose the correct {mode === "Demo" ? "melody" : "anime"}.</p>
            <div className="my-6 flex flex-wrap gap-3">
                <button className={primary} disabled={loading} onClick={loadQuiz}>{loading ? "Loading openings…" : "New anime quiz"}</button>
                <button className={secondary} disabled={loading} onClick={() => startGame(demoQuestions, "Demo")}>Offline demo</button>
            </div>
            {error && <p role="alert" className="mb-5 rounded-xl border border-red-800 bg-red-950/50 p-4 text-sm text-red-200">{error}</p>}
            {current && <>
                <div className="mb-4 grid grid-cols-2 gap-3">
                    <div className="rounded-xl bg-zinc-900 p-4"><p className="text-xs uppercase text-zinc-400">Round</p><p className="text-2xl font-bold">{round + 1} / {questions.length}</p></div>
                    <div className="rounded-xl bg-zinc-900 p-4"><p className="text-xs uppercase text-zinc-400">Score</p><p className="text-2xl font-bold text-violet-300">{score} / {questions.length}</p></div>
                </div>
                <div className="mb-5 flex gap-1" aria-hidden="true">{questions.map((q, i) => <div key={q.id} className={`h-1.5 flex-1 rounded-full ${i <= round ? "bg-violet-500" : "bg-zinc-800"}`} />)}</div>
                <section className="rounded-2xl border border-zinc-800 bg-zinc-900/70 p-5 sm:p-7">
                    <div className="rounded-xl bg-violet-950/60 p-4 sm:p-6">
                        <h2 className="font-semibold">Mystery track {round + 1}</h2>
                        <p className="mb-4 text-sm text-violet-200">Press play to hear the opening</p>
                        
                        <audio
                            key={`${session}-${round}-${trackAttempt}-${sourceIndex}`}
                            ref={audio}
                            src={replacingTrack ? undefined : sources[sourceIndex]}
                            controls
                            autoPlay
                            preload="metadata"
                            className="w-full"
                            aria-label="Mystery track audio"
                            onError={handleMediaError}
                        />
                        {replacingTrack && (
                            <p className="text-sm text-gray-400">
                                Loading another opening...
                            </p>
                        )}
                        {mediaError && <p role="alert" className="mt-3 text-sm text-red-200">This media link could not be played. Skip this round or use offline demo.</p>}
                    </div>
                    <h2 className="mb-3 mt-6 font-semibold">Choose one answer</h2>
                    <div className="grid gap-3 sm:grid-cols-2">
                        {current.options.map((option, i) => {
                            const color = guess !== null && option === current.answer ? "border-green-500 bg-green-950/60" : guess === option ? "border-red-500 bg-red-950/60" : "border-zinc-700 hover:bg-zinc-800";
                            return <button key={option} disabled={guess !== null || loading} onClick={() => answer(option)} className={`min-h-16 rounded-xl border p-4 text-left ${color}`}><span className="mr-3 font-semibold text-violet-300">{"ABCD"[i]}</span>{option}</button>;
                        })}
                    </div>
                    <div aria-live="polite" className="my-4 min-h-12 text-sm text-zinc-300">{guess !== null ? <><p className="font-semibold">{guess === current.answer ? "Correct!" : `Correct answer: ${current.answer}`}</p><p>{[current.song, current.artist].filter(Boolean).join(" — ")}</p></> : "Each correct answer earns one point."}</div>
                    <button className={`${primary} w-full`} disabled={(guess === null && !mediaError) || loading} onClick={nextRound}>{guess === null && mediaError ? "Skip unavailable track" : round === questions.length - 1 ? "View results" : "Next round →"}</button>
                </section>
            </>}
            {finished && <section className="rounded-2xl border border-zinc-800 bg-zinc-900 p-8 text-center" aria-live="polite"><h2 className="text-2xl font-bold">Quiz complete!</h2><p className="my-4 text-5xl font-bold text-violet-300">{score} / {questions.length}</p><button className={secondary} disabled={loading} onClick={() => startGame(questions, mode)}>Replay quiz</button></section>}
            {!current && !finished && <section className="rounded-2xl border border-zinc-800 bg-zinc-900 p-8"><h2 className="text-xl font-semibold">Ready to play?</h2><p className="mt-2 text-zinc-400">Start a new anime quiz or try three offline melody questions.</p></section>}
            <footer className="mt-8 text-center text-xs text-zinc-400">Anime OP Quiz · Music metadata from <a className="underline" href="https://anisongdb.com/" target="_blank" rel="noreferrer">AnisongDB</a></footer>
        </main>
    );
}
