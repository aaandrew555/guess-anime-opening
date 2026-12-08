import { redirect } from "next/navigation";
import { getAuth } from "./supabase/auth.js";

// Require a verified account and a saved player profile
export async function requireRoomUser() {
    const { supabase, user } = await getAuth();
    if (!user) redirect("/login");

    const { data: profile, error } = await supabase.from("profiles")
        .select("id").eq("id", user.id).maybeSingle();

    if (error) throw new Error("Could not load player profile");
    if (!profile) redirect("/account");

    return { supabase, user };
}
