import { createServerClient } from "@supabase/ssr";
import { NextResponse } from "next/server";

// Refresh session cookies before rendering a page
export async function proxy(request) {
    let response = NextResponse.next({ request });

    const supabase = createServerClient(
        process.env.NEXT_PUBLIC_SUPABASE_URL,
        process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
        {
            cookies: {
                getAll() {
                    return request.cookies.getAll();
                },
                setAll(items, headers = {}) {
                    items.forEach(({ name, value }) => {
                        request.cookies.set(name, value);
                    });

                    response = NextResponse.next({ request });

                    items.forEach(({ name, value, options }) => {
                        response.cookies.set(name, value, options);
                    });

                    Object.entries(headers).forEach(([name, value]) => {
                        response.headers.set(name, value);
                    });
                }
            }
        }
    );

    await supabase.auth.getClaims();
    response.headers.set("Cache-Control", "private, no-store");

    return response;
}

// Refresh sessions on application pages but not static files or the quiz API
export const config = {
    matcher: ["/((?!_next/static|_next/image|favicon.ico|audio/|api/questions|.*\\.(?:svg|png|jpg|jpeg|gif|webp|wav|mp3|webm|ico)$).*)"]
};
