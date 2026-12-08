import { NextResponse } from "next/server";
import { createClient } from "../../../lib/supabase/server.js";

// Finish email confirmation using either a PKCE code or a token hash
export async function GET(request) {
    const params = new URL(request.url).searchParams;
    const origin = process.env.APP_URL || "http://localhost:3000";
    const supabase = await createClient();
    const code = params.get("code");
    const tokenHash = params.get("token_hash");

    if (code) {
        const { error } = await supabase.auth.exchangeCodeForSession(code);
        if (!error) return NextResponse.redirect(new URL("/account", origin));
    } else if (tokenHash && params.get("type") === "email") {
        const { error } = await supabase.auth.verifyOtp({
            token_hash: tokenHash,
            type: "email"
        });
        if (!error) return NextResponse.redirect(new URL("/account", origin));
    }

    return NextResponse.redirect(new URL("/login?error=confirmation", origin));
}
