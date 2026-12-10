const ROOT = "https://api.myanimelist.net/v2";
export const validUsername = value => typeof value === "string" && /^[A-Za-z0-9_-]{1,32}$/.test(value);

// Request public MAL data with the application's server-side client ID
async function malGet(path, params, fetcher = fetch) {
    const clientId = process.env.MAL_CLIENT_ID;
    if (!clientId) throw new Error("Configure MAL_CLIENT_ID on the server first");
    const url = new URL(ROOT + path);
    Object.entries(params).forEach(([key, value]) => url.searchParams.set(key, String(value)));
    const response = await fetcher(url, {
        headers: { "X-MAL-CLIENT-ID": clientId, Accept: "application/json" },
        cache: "no-store", signal: AbortSignal.timeout(12000)
    });
    if (!response.ok) throw new Error(`MAL returned HTTP ${response.status}${[403, 404].includes(response.status) ? " (check the username and public list settings)" : ""}`);
    const data = await response.json();
    if (!Array.isArray(data.data)) throw new Error("Unexpected MAL response");
    return data;
}

// Import every page of a public completed list
export async function fetchWatched(username, fetcher = fetch) {
    if (!validUsername(username)) throw new Error("Enter a valid MAL username");
    const ids = new Set();
    for (let offset = 0; ; offset += 1000) {
        const page = await malGet(`/users/${encodeURIComponent(username)}/animelist`, {
            status: "completed", limit: 1000, offset
        }, fetcher);
        for (const { node } of page.data) if (Number.isInteger(node?.id) && node.id > 0) ids.add(node.id);
        if (!page.paging?.next) return [...ids];
        if (!page.data.length || offset >= 49000) throw new Error("MAL list pagination exceeded the supported limit");
    }
}

// Fetch the current popularity ranking, not the highest-rated ranking
export async function fetchPopular(fetcher = fetch) {
    const result = await malGet("/anime/ranking", { ranking_type: "bypopularity", limit: 150 }, fetcher);
    const ids = [...new Set(result.data.map(item => item.node?.id).filter(id => Number.isInteger(id) && id > 0))];
    if (ids.length !== 150) throw new Error("MAL did not return 150 distinct popular anime");
    return ids;
}

// Search the full MAL catalogue rather than only the current quiz pool
export async function searchAnime(query, fetcher = fetch) {
    const result = await malGet("/anime", { q: query, limit: 12, fields: "alternative_titles" }, fetcher);
    return result.data.flatMap(({ node }) => Number.isInteger(node?.id) && typeof node.title === "string" ? [{
        id: node.id, title: node.title, english: node.alternative_titles?.en || ""
    }] : []);
}
