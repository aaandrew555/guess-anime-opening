import Link from "next/link";
import { getAuth } from "../lib/supabase/auth.js";
import { logout } from "../app/auth/actions.js";

// Render account navigation without changing the quiz page
export default async function AuthNav() {
    const { supabase, user } = await getAuth();
    let username;

    if (user) {
        const { data } = await supabase.from("profiles")
            .select("username").eq("id", user.id).maybeSingle();

        username = data?.username;
    }

    return (
        <nav className="account-nav" aria-label="Account navigation">
            <Link href="/" className="account-home">Quiz</Link>

            <div className="account-links">
                {user ? (
                    <>
                        <Link href="/rooms">Multiplayer</Link>
                        <Link href="/account">{username || "My account"}</Link>
                        <form action={logout}>
                            <button className="account-nav-button" type="submit">Log out</button>
                        </form>
                    </>
                ) : (
                    <>
                        <Link href="/login">Log in</Link>
                        <Link className="account-nav-button" href="/register">Register</Link>
                    </>
                )}
            </div>
        </nav>
    );
}
