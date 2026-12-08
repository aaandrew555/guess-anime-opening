import { requireRoomUser } from "../../../lib/room-auth.js";
import RoomLobby from "../../../components/RoomLobby.jsx";
import Link from "next/link";

// Verify membership before rendering the lobby
export default async function LobbyPage({ params }) {
    const { supabase, user } = await requireRoomUser();
    const { id } = await params;
    if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id)) {
        return <main className="rooms-page"><p>Invalid room.</p><Link href="/rooms">Back to rooms</Link></main>;
    }

    const { data, error } = await supabase.rpc("quiz_game_snapshot", { p_room_id: id });
    if (error || !data) {
        return (
            <main className="rooms-page">
                <section className="room-card">
                    <h1>Room unavailable</h1>
                    <p>{error ? "Could not load the room. Try again." : "Join using a room code first, or the room has been closed."}</p>
                    <Link href="/rooms">Back to rooms</Link>
                </section>
            </main>
        );
    }

    return <RoomLobby key={id} initial={data} userId={user.id} />;
}
