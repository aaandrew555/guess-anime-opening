import { redirect } from "next/navigation";
import AuthForm from "../../components/AuthForm.jsx";
import { getAuth } from "../../lib/supabase/auth.js";

export const metadata = { title: "Log in | Anime OP Quiz", robots: { index: false, follow: false } };

// Display the login page for signed-out players
export default async function LoginPage({ searchParams }) {
    const { user } = await getAuth();
    if (user) redirect("/account");

    const { error, notice } = await searchParams;
    return <AuthForm mode="login" error={error} notice={notice} />;
}
