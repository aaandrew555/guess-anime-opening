// Shuffle a copy without changing the original array
export function shuffle(items, random = Math.random) {
    const result = [...items];
    for (let i = result.length - 1; i > 0; i--) {
        const j = Math.floor(random() * (i + 1));
        [result[i], result[j]] = [result[j], result[i]];
    }
    return result;
}

// Return one point for a correct guess
export function pointsFor(question, guess) {
    return guess === question.answer ? 1 : 0;
}

// Find an opening not already used or rejected in this quiz
export function findReplacement(candidates, questions, failedTitles) {
    const used = new Set(questions.map(question => question.answer.toLowerCase()));
    return candidates.find(question => {
        const title = question.answer.toLowerCase();
        return !used.has(title) && !failedTitles.has(title);
    });
}

// Keep the original question ID when replacing a round
export function replaceQuestion(questions, round, replacement) {
    return questions.map((question, index) =>
        index === round ? { ...replacement, id: question.id } : question
    );
}
