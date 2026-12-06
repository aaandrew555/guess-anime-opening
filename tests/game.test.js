import test from "node:test";
import assert from "node:assert/strict";
import { shuffle, pointsFor } from "../lib/game.js";
import { demoQuestions } from "../lib/questions.js";

test("scores only correct answers", () => {
    assert.equal(pointsFor(demoQuestions[0], demoQuestions[0].answer), 1);
    assert.equal(pointsFor(demoQuestions[0], "wrong"), 0);
});
test("shuffle keeps all values and does not mutate input", () => {
    const input = [1, 2, 3];
    assert.deepEqual(shuffle(input, () => 0).sort(), input);
    assert.deepEqual(input, [1, 2, 3]);
});
