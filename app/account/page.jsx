import Link from "next/link";
import { redirect } from "next/navigation";
import { getAuth } from "../../lib/supabase/auth.js";
import { saveProfile } from "../auth/actions.js";
import SubmitButton from "../../components/SubmitButton.jsx";

export const metadata = { title: "My account | Anime OP Quiz", robots: { index: false, follow: false } };

const errors = {
    username: "Use 3–24 letters, numbers, underscores or hyphens.",
    taken: "That username is already taken. Choose another one.",
    profile: "Could not save your profile. Check the profiles table and its permissions.",
    logout: "Could not log out. Please try again."
};

// Show and update the signed-in player's profile
export default async function AccountPage({ searchParams }) {
    const { supabase, user } = await getAuth();
    if (!user) redirect("/login");

    const { error, notice } = await searchParams;
    const { data: profile, error: profileError } = await supabase.from("profiles")
        .select("username").eq("id", user.id).maybeSingle();

    return (
        <main className="account-page">
            <section className="account-card">
                <h1>{profile ? "My account" : "Choose a username"}</h1>
                <p className="account-muted">Signed in as {user.email}</p>

                {profileError && (
                    <p className="account-alert account-error" role="alert">Could not load your profile. Check the database setup.</p>
                )}
                {typeof error === "string" && Object.hasOwn(errors, error) && (
                    <p className="account-alert account-error" role="alert">{errors[error]}</p>
                )}
                {notice === "saved" && !profileError && (
                    <p className="account-alert" role="status">Profile saved.</p>
                )}

                <form className="account-form" action={saveProfile}>
                    <label htmlFor="username">Username</label>
                    <input
                        id="username"
                        name="username"
                        defaultValue={profile?.username || ""}
                        minLength={3}
                        maxLength={24}
                        pattern="[A-Za-z0-9_\-]{3,24}"
                        autoComplete="nickname"
                        required
                    />
                    <p className="account-muted">3–24 letters, numbers, underscores or hyphens.</p>
                    <SubmitButton>Save profile</SubmitButton>
                </form>

                <Link className="account-back" href="/">Back to quiz</Link>
            </section>
        </main>
    );
}
