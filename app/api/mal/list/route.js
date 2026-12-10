import { createClient } from "../../../../lib/supabase/server.js";
import { createAdmin } from "../../../../lib/supabase/admin.js";
import { fetchWatched, validUsername } from "../../../../lib/mal.js";

export const maxDuration = 120;

// Link or refresh the signed-in player's public list
export async function POST(request) {
    if (!request.headers.get("content-type")?.startsWith("application/json")) return Response.json({ error: "Expected JSON" }, { status: 415 });
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return Response.json({ error: "Log in first" }, { status: 401 });
    try {
        const { username, unlink } = await request.json();
        const admin = createAdmin();
        if (unlink === true) {
            const { error } = await admin.from("mal_lists").delete().eq("user_id", user.id);
            if (error) throw new Error("Could not unlink MAL");
            return Response.json({ list: null });
        }
        if (!validUsername(username)) return Response.json({ error: "Enter a valid MAL username" }, { status: 400 });
        const { data: profile } = await supabase.from("profiles").select("id").eq("id", user.id).maybeSingle();
        if (!profile) return Response.json({ error: "Save your quiz username first" }, { status: 409 });
        const ids = await fetchWatched(username);
        const list = { user_id: user.id, username, anime_ids: ids, synced_at: new Date().toISOString() };
        const { error } = await admin.from("mal_lists").upsert(list, { onConflict: "user_id" });
        if (error) throw new Error("Could not save your MAL list. Check the migration");
        return Response.json({ list: { username, count: ids.length, synced_at: list.synced_at } });
    } catch (error) {
        return Response.json({ error: error.message || "Could not import MAL list" }, { status: 502 });
    }
}
