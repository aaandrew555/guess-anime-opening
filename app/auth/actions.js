"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createClient } from "../../lib/supabase/server.js";

// Read and validate email and password form values
function credentials(formData) {
    return {
        email: String(formData.get("email") ?? "").trim(),
        password: String(formData.get("password") ?? "")
    };
}

// Register an account with Supabase Auth
export async function register(formData) {
    const { email, password } = credentials(formData);

    if (!email || password.length < 8 || password.length > 72)
        redirect("/register?error=invalid");

    const supabase = await createClient();
    const siteUrl = process.env.APP_URL || "http://localhost:3000";

    const { data, error } = await supabase.auth.signUp({
        email,
        password,
        options: {
            emailRedirectTo: new URL("/auth/callback", siteUrl).href
        }
    });

    if (error) {
        if (error.code === "over_email_send_rate_limit" || error.code === "email_address_not_authorized")
            redirect("/register?error=email_delivery");

        redirect("/register?error=signup");
    }

    if (!data.session) redirect("/login?notice=confirm");

    revalidatePath("/", "layout");
    redirect("/account");
}

// Sign in using email and password
export async function login(formData) {
    const { email, password } = credentials(formData);
    const supabase = await createClient();

    const { error } = await supabase.auth.signInWithPassword({ email, password });

    if (error) {
        if (error.code === "email_not_confirmed")
            redirect("/login?error=unconfirmed");

        redirect("/login?error=login");
    }

    revalidatePath("/", "layout");
    redirect("/account");
}

// End the session on the current browser
export async function logout() {
    const supabase = await createClient();
    const { error } = await supabase.auth.signOut({ scope: "local" });

    if (error) redirect("/account?error=logout");

    revalidatePath("/", "layout");
    redirect("/");
}

// Save a username for the verified user only
export async function saveProfile(formData) {
    const supabase = await createClient();
    const { data, error: authError } = await supabase.auth.getUser();

    if (authError || !data.user) redirect("/login");

    const username = String(formData.get("username") ?? "").trim();

    if (!/^[a-zA-Z0-9_-]{3,24}$/.test(username))
        redirect("/account?error=username");

    const { error } = await supabase.from("profiles").upsert({
        id: data.user.id,
        username
    }, { onConflict: "id" });

    if (error?.code === "23505") redirect("/account?error=taken");
    if (error) redirect("/account?error=profile");

    revalidatePath("/", "layout");
    redirect("/account?notice=saved");
}
