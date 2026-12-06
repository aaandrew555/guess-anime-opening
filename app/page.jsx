"use client";

import { useRef, useState } from "react";
import AudioPlayer from "../components/AudioPlayer.jsx";
import { demoQuestions } from "../lib/questions.js";
import { pointsFor, findReplacement, replaceQuestion } from "../lib/game.js";

// Retrieve questions through the backend
async function requestQuestions() {
    const response = await fetch("/api/questions", { cache: "no-store" });
    const data = await response.json();

    if (!response.ok) throw new Error(data.error || "Quiz request failed");
    if (!Array.isArray(data.questions) || !data.questions.length)
        throw new Error("No questions received");

    return data.questions;
}

// Manage the quiz and current round
export default function Home() {
    const [questions, setQuestions] = useState([]);
    const [mode, setMode] = useState("");
    const [round, setRound] = useState(0);
    const [score, setScore] = useState(0);
    const [guess, setGuess] = useState(null);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState("");
    const [mediaError, setMediaError] = useState(false);
    const [mediaReady, setMediaReady] = useState(false);
    const [replacingTrack, setReplacingTrack] = useState(false);
    const [session, setSession] = useState(0);
    const [trackAttempt, setTrackAttempt] = useState(0);

    const audio = useRef(null);
    const busy = useRef(false);
    const answered = useRef(false);
    const failedTitles = useRef(new Set());
    const current = questions[round];
    const finished = questions.length > 0 && round >= questions.length;
    const blocked = loading || replacingTrack;

    // Reset progress when a new game begins
    function startGame(items, source) {
        audio.current?.pause();
        failedTitles.current.clear();
        answered.current = false;
        setQuestions(items);
        setMode(source);
        setRound(0);
        setScore(0);
        setGuess(null);
        setMediaError(false);
        setMediaReady(false);
        setError("");
        setTrackAttempt(0);
        setSession(previous => previous + 1);
    }

    // Load anime questions from the backend
    async function loadQuiz() {
        if (busy.current) return;
        busy.current = true;
        setLoading(true);
        setMediaReady(false);
        setError("");
        audio.current?.pause();

        try {
            startGame(await requestQuestions(), "AnisongDB");
        } catch (error) {
            setError(error.message);
        } finally {
            busy.current = false;
            setLoading(false);
        }
    }

    // Replace a failed opening without changing the round or score
    async function replaceOpening() {
        if (!current || busy.current || answered.current) return;

        audio.current?.pause();
        failedTitles.current.add(current.answer.toLowerCase());
        setMediaReady(false);
        setMediaError(false);

        if (mode === "Demo") {
            setMediaError(true);
            return;
        }

        busy.current = true;
        setReplacingTrack(true);

        try {
            let replacement;

            // Allow a few requests when a batch contains previously used anime
            for (let attempt = 0; attempt < 3 && !replacement; attempt++) {
                const candidates = await requestQuestions();
                replacement = findReplacement(candidates, questions, failedTitles.current);
            }

            if (!replacement) throw new Error("No replacement opening available");

            setQuestions(previous => replaceQuestion(previous, round, replacement));
            setTrackAttempt(previous => previous + 1);
        } catch (error) {
            console.error("Opening replacement failed:", error);
            setMediaError(true);
        } finally {
            busy.current = false;
            setReplacingTrack(false);
        }
    }

    // Record a single answer and stop playback
    function answer(option) {
        if (answered.current || busy.current || !mediaReady || mediaError) return;

        answered.current = true;
        audio.current?.pause();
        setGuess(option);
        setScore(previous => previous + pointsFor(current, option));
    }

    // Move to the next round after an answer
    function nextRound() {
        if (!answered.current || busy.current) return;

        audio.current?.pause();
        answered.current = false;
        setGuess(null);
        setMediaError(false);
        setMediaReady(false);
        setTrackAttempt(0);
        setRound(previous => previous + 1);
    }

    // Select the answer button appearance
    function answerClass(option) {
        if (guess !== null && option === current.answer) return "answer-option correct";
        if (guess === option) return "answer-option incorrect";
        return "answer-option";
    }

    return (
        <main className="quiz-page">
            <header className="site-header">
                <div className="brand">
                    <span className="brand-icon" aria-hidden="true">♫</span>
                    <div>
                        <p className="brand-name">Anime OP Quiz</p>
                        <p className="muted-text">Listen. Guess. Repeat.</p>
                    </div>
                </div>
                <span className="mode-label">{mode || "Prototype v0.4"}</span>
            </header>

            <h1>Guess the opening</h1>
            <p className="intro-text">
                Listen to the music and choose the correct {mode === "Demo" ? "melody" : "anime"}.
            </p>

            <div className="quiz-actions">
                <button className="button primary-button" disabled={blocked} onClick={loadQuiz}>
                    {loading ? "Loading openings…" : "New anime quiz"}
                </button>
                <button className="button secondary-button" disabled={blocked} onClick={() => startGame(demoQuestions, "Demo")}>
                    Offline demo
                </button>
            </div>

            {error && <p className="error-message" role="alert">{error}</p>}

            {current && (
                <>
                    <div className="quiz-stats">
                        <div className="stat-card">
                            <p className="stat-label">Round</p>
                            <p className="stat-value">{round + 1} / {questions.length}</p>
                        </div>
                        <div className="stat-card">
                            <p className="stat-label">Score</p>
                            <p className="stat-value accent-text">{score} / {questions.length}</p>
                        </div>
                    </div>

                    <div className="progress-bar" aria-hidden="true">
                        {questions.map((question, index) => (
                            <div
                                key={question.id}
                                className={`progress-step ${index <= round ? "active" : ""}`}
                            />
                        ))}
                    </div>

                    <section className="quiz-card">
                        <div className="track-panel">
                            <h2>Mystery track {round + 1}</h2>
                            <p className="track-description">Press play to hear the opening</p>

                            {!loading && !replacingTrack && !mediaError && (
                                <AudioPlayer
                                    key={`${session}-${round}-${trackAttempt}`}
                                    current={current}
                                    audio={audio}
                                    answered={guess !== null}
                                    onReady={setMediaReady}
                                    onUnavailable={replaceOpening}
                                />
                            )}

                            {replacingTrack && (
                                <p className="media-status" role="status">Loading another opening…</p>
                            )}

                            {mediaError && (
                                <div className="media-status" role="alert">
                                    <p className="error-text">No playable opening could be loaded.</p>
                                    {mode !== "Demo" ? (
                                        <button className="button secondary-button" onClick={replaceOpening}>
                                            Try another opening
                                        </button>
                                    ) : (
                                        <button className="button secondary-button" onClick={() => startGame(demoQuestions, "Demo")}>
                                            Restart demo
                                        </button>
                                    )}
                                </div>
                            )}
                        </div>

                        <h2 className="answer-heading">Choose one answer</h2>
                        <div className="answer-grid">
                            {current.options.map((option, index) => (
                                <button
                                    key={option}
                                    className={answerClass(option)}
                                    disabled={guess !== null || blocked || !mediaReady || mediaError}
                                    onClick={() => answer(option)}
                                >
                                    <span className="answer-letter">{"ABCD"[index]}</span>
                                    {option}
                                </button>
                            ))}
                        </div>

                        <div className="answer-feedback" aria-live="polite">
                            {guess !== null ? (
                                <>
                                    <p className="feedback-title">
                                        {guess === current.answer ? "Correct!" : `Correct answer: ${current.answer}`}
                                    </p>
                                    <p>{[current.song, current.artist].filter(Boolean).join(" — ")}</p>
                                </>
                            ) : (
                                <p>Each correct answer earns one point.</p>
                            )}
                        </div>

                        <button
                            className="button primary-button next-button"
                            disabled={guess === null || blocked}
                            onClick={nextRound}
                        >
                            {round === questions.length - 1 ? "View results" : "Next round →"}
                        </button>
                    </section>
                </>
            )}

            {finished && (
                <section className="quiz-card results-card" aria-live="polite">
                    <h2>Quiz complete!</h2>
                    <p className="final-score">{score} / {questions.length}</p>
                    <button className="button secondary-button" disabled={blocked} onClick={() => startGame(questions, mode)}>
                        Replay quiz
                    </button>
                </section>
            )}

            {!current && !finished && (
                <section className="quiz-card welcome-card">
                    <h2>Ready to play?</h2>
                    <p className="muted-text">Start a new anime quiz or try three offline melody questions.</p>
                </section>
            )}

            <footer className="site-footer">
                Anime OP Quiz · Music metadata from{" "}
                <a href="https://anisongdb.com/" target="_blank" rel="noreferrer">AnisongDB</a>
            </footer>
        </main>
    );
}
