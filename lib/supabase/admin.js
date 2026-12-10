import "server-only";
import { createClient } from "@supabase/supabase-js";

// Create a privileged server client without a player session
export function createAdmin() {
    const secret = process.env.SUPABASE_SECRET_KEY;
    if (!secret) throw new Error("Missing SUPABASE_SECRET_KEY");
    return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, secret, {
        auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }
    });
}
