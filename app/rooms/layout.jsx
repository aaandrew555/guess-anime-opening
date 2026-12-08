import "./rooms.css";

export const metadata = {
    title: "Multiplayer | Anime OP Quiz",
    robots: { index: false, follow: false }
};

// Load multiplayer styles only for room pages
export default function RoomsLayout({ children }) {
    return children;
}
