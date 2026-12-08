"use client";

import { useFormStatus } from "react-dom";

// Disable duplicate submissions while the server action runs
export default function SubmitButton({ children }) {
    const { pending } = useFormStatus();

    return (
        <button className="account-primary" type="submit" disabled={pending}>
            {pending ? "Please wait…" : children}
        </button>
    );
}
