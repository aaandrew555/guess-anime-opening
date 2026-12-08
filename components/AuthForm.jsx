import Link from "next/link";
import { login, register } from "../app/auth/actions.js";
import SubmitButton from "./SubmitButton.jsx";

const errors = {
    invalid: "Enter a valid email and a password of 8–72 characters.",
    signup: "Registration failed. Check your details or try logging in.",
    email_delivery: "Confirmation email could not be sent. Check the project's email settings.",
    login: "Login failed. Check your email and password.",
    unconfirmed: "Confirm your email before logging in.",
    confirmation: "This confirmation link is invalid or expired. Try logging in."
};

// Render a shared login or registration form
export default function AuthForm({ mode, error, notice }) {
    const signingUp = mode === "register";

    return (
        <main className="account-page">
            <section className="account-card">
                <h1>{signingUp ? "Create an account" : "Log in"}</h1>
                <p className="account-muted">Join your friends in Anime OP Quiz.</p>

                {typeof error === "string" && Object.hasOwn(errors, error) && (
                    <p className="account-alert account-error" role="alert">{errors[error]}</p>
                )}
                {notice === "confirm" && (
                    <p className="account-alert" role="status">If registration was successful, check your email to confirm your account.</p>
                )}

                <form className="account-form" action={signingUp ? register : login}>
                    <label htmlFor="email">Email</label>
                    <input id="email" name="email" type="email" autoComplete="email" required />

                    <label htmlFor="password">Password</label>
                    <input
                        id="password"
                        name="password"
                        type="password"
                        autoComplete={signingUp ? "new-password" : "current-password"}
                        minLength={signingUp ? 8 : undefined}
                        maxLength={signingUp ? 72 : undefined}
                        required
                    />
                    {signingUp && <p className="account-muted">Use at least 8 characters.</p>}

                    <SubmitButton>{signingUp ? "Register" : "Log in"}</SubmitButton>
                </form>

                <p className="account-switch">
                    {signingUp ? "Already registered? " : "No account yet? "}
                    <Link href={signingUp ? "/login" : "/register"}>
                        {signingUp ? "Log in" : "Register"}
                    </Link>
                </p>
            </section>
        </main>
    );
}
