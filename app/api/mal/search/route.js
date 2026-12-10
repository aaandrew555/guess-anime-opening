import { createClient } from "../../../../lib/supabase/server.js";
import { searchAnime } from "../../../../lib/mal.js";

const cache = new Map();

// Return only public anime names and IDs to authenticated players
export async function GET(request) {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return Response.json({ error: "Log in first" }, { status: 401 });
    const query = new URL(request.url).searchParams.get("q")?.trim() || "";
    if (query.length < 3 || query.length > 100) return Response.json({ results: [] });
    const key = query.toLowerCase();
    try {
        let entry = cache.get(key);
        if (!entry || entry.expires < Date.now()) {
            entry = { results: await searchAnime(query), expires: Date.now() + 300000 };
            if (cache.size >= 300) cache.delete(cache.keys().next().value);
            cache.set(key, entry);
        }
        return Response.json({ results: entry.results });
    } catch (error) {
        return Response.json({ error: error.message }, { status: 502 });
    }
}
