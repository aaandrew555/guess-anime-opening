import "./globals.css";

export const metadata = {
    title: "Anime OP Quiz | Guess the opening",
    description: "Listen to anime openings and guess the anime in a five-round music quiz."
};

// Create the shared page layout
export default function RootLayout({ children }) {
    return <html lang="en"><body>{children}</body></html>;
}
