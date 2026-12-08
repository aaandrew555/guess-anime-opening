import "./globals.css";
import "./auth.css";
import AuthNav from "../components/AuthNav.jsx";

export const metadata = {
    title: "Anime OP Quiz | Guess the opening",
    description: "Listen to anime openings and guess the anime in a five-round music quiz."
};

// Create the shared page layout with account navigation
export default function RootLayout({ children }) {
    return (
        <html lang="en">
            <body>
                <AuthNav />
                {children}
            </body>
        </html>
    );
}
