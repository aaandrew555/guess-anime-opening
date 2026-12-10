import { createClient as createAdminClient } from "@supabase/supabase-js";
import { createClient } from "../../../../../lib/supabase/server.js";
import { prepareMalPool } from "../../../../../lib/mal-pool.js";

export const maxDuration = 120;

// Generate the shared quiz on the server and never send its answers to the host
export async function POST(request, { params }) {
    const { id } = await params;
    if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id))
        return Response.json({ error: "Invalid room" }, { status: 400 });

    if (!request.headers.get("content-type")?.startsWith("application/json"))
        return Response.json({ error: "Expected JSON" }, { status: 415 });

    try {
        const supabase = await createClient();
        const { data: auth, error: authError } = await supabase.auth.getUser();
        if (authError || !auth.user)
            return Response.json({ error: "Log in first" }, { status: 401 });

        const { data: snapshot, error } = await supabase.rpc("quiz_room_snapshot", { p_room_id: id });
        if (error || !snapshot || snapshot.room.host_id !== auth.user.id)
            return Response.json({ error: "Only the room host can start the game" }, { status: 403 });

        if (snapshot.room.status !== "waiting" || snapshot.players.length < 2 || snapshot.players.some(player => !player.ready))
            return Response.json({ error: "At least two players must be ready" }, { status: 409 });

        const secret = process.env.SUPABASE_SECRET_KEY;
        if (!secret) return Response.json({ error: "Missing server SUPABASE_SECRET_KEY in .env.local" }, { status: 500 });

        // Use a separate privileged client without browser cookies or sessions
        const admin = createAdminClient(process.env.NEXT_PUBLIC_SUPABASE_URL, secret, {
            auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }
        });
        const { data: lists, error: listError } = await admin.from("mal_lists")
            .select("user_id, anime_ids").in("user_id", snapshot.players.map(player => player.user_id));
        if (listError) throw new Error("Could not load MAL lists. Check migration");
        const { questions, slots } = await prepareMalPool(snapshot.room, lists);
        const { error: startError } = await admin.rpc("quiz_start_mal_game", {
            p_room_id: id,
            p_host_id: auth.user.id,
            p_questions: questions,
            p_slot_owners: slots,
            p_revision: snapshot.room.revision
        });
        if (startError) {
            console.error("Room start failed:", startError.message);
            return Response.json({ error: "Could not start the game. Check readiness and the gameplay SQL setup." }, { status: 409 });
        }
        return Response.json({ ok: true });
    } catch (error) {
        console.error("Multiplayer start failed:", error.message);
        return Response.json({ error: error.message || "Could not load enough openings. Try again or reduce the round count." }, { status: 502 });
    }
}
