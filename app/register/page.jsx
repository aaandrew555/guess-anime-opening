import { redirect } from "next/navigation";
import AuthForm from "../../components/AuthForm.jsx";
import { getAuth } from "../../lib/supabase/auth.js";

export const metadata = { title: "Register | Anime OP Quiz", robots: { index: false, follow: false } };

// Display the registration page for signed-out players
export default async function RegisterPage({ searchParams }) {
    const { user } = await getAuth();
    if (user) redirect("/account");

    const { error, notice } = await searchParams;
    return <AuthForm mode="register" error={error} notice={notice} />;
}
