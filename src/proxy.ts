import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { secureCookies } from "@/server/http";
import { supabaseUrl, anonKey } from "@/server/config";

// Server components cannot set cookies. Refresh before rendering; auth.getUser()
// in the handler or layout still verifies the identity before loading any data.
export async function proxy(request: NextRequest) {
  if (!supabaseUrl || !anonKey || !request.cookies.getAll().some(cookie => cookie.name.startsWith("sb-"))) {
    return NextResponse.next();
  }
  let response = NextResponse.next({ request });
  const client = createServerClient(supabaseUrl, anonKey, {
    cookieOptions: {
      httpOnly: true, sameSite: "lax", path: "/",
      secure: request.nextUrl.protocol === "https:" || secureCookies(request.headers),
    },
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll(values, headers) {
        for (const { name, value } of values) request.cookies.set(name, value);
        response = NextResponse.next({ request });
        for (const { name, value, options } of values) response.cookies.set(name, value, options);
        for (const [name, value] of Object.entries(headers ?? {})) response.headers.set(name, value);
        response.headers.set("Cache-Control", "private, no-store");
      },
    },
  });
  await client.auth.getClaims();
  return response;
}

export const config = { matcher: ["/((?!api/|_next/|favicon.ico|.*\\..*).*)"] };
