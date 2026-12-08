import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";

// Create a request-specific client using session cookies
export async function createClient() {
    const cookieStore = await cookies();

    return createServerClient(
        process.env.NEXT_PUBLIC_SUPABASE_URL,
        process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
        {
            cookies: {
                getAll() {
                    return cookieStore.getAll();
                },
                setAll(items) {
                    try {
                        items.forEach(({ name, value, options }) => {
                            cookieStore.set(name, value, options);
                        });
                    } catch {
                        // Server components cannot set cookies; proxy refreshes them
                    }
                }
            }
        }
    );
}
