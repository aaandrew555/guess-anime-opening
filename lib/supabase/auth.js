import { cache } from "react";
import { createClient } from "./server.js";

// Verify the signed-in user and reuse the result within one render
export const getAuth = cache(async function getAuth() {
    const supabase = await createClient();
    const { data, error } = await supabase.auth.getUser();

    return { supabase, user: error ? null : data.user };
});
