import { fetchQuestions } from "../../../lib/anisongdb.js";

export const dynamic = "force-dynamic";

// Return a new quiz or a readable upstream error
export async function GET() {
    try {
        return Response.json({ source: "AnisongDB", questions: await fetchQuestions() }, {
            headers: { "Cache-Control": "no-store" }
        });
    } catch (error) {
        console.error("AnisongDB request failed", error);
        const message = error.name === "TimeoutError" ? "AnisongDB request timed out" : error.message;
        return Response.json({ error: `${message}. Try again or choose demo mode.` }, { status: 502 });
    }
}
