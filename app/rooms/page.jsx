import { requireRoomUser } from "../../lib/room-auth.js";
import RoomsHome from "../../components/RoomsHome.jsx";

// Load rooms visible to the signed-in user
export default async function RoomsPage() {
    const { supabase } = await requireRoomUser();
    const { data, error } = await supabase.from("rooms")
        .select("id, code, status").order("created_at", { ascending: false });

    return <RoomsHome rooms={data ?? []} loadError={Boolean(error)} />;
}
