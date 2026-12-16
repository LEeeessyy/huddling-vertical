import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";

export function authOrigin() {
  const deploymentHost = process.env.VERCEL_ENV === "production"
    ? process.env.VERCEL_PROJECT_PRODUCTION_URL
    : process.env.VERCEL_URL;
  const configured = process.env.AUTH_APP_URL ?? (deploymentHost
    ? `https://${deploymentHost}`
    : "http://localhost:3000");
  return new URL(configured).origin;
}

export async function createAuthClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) throw new Error("Supabase Auth configuration missing");

  const store = await cookies();
  return createServerClient(url, key, {
    cookieOptions: { httpOnly: true, secure: authOrigin().startsWith("https:"), sameSite: "lax", path: "/" },
    cookies: {
      getAll: () => store.getAll(),
      setAll: (updates) => {
        for (const { name, value, options } of updates) store.set(name, value, options);
      },
    },
    global: {
      fetch: (input, init) => fetch(input, { ...init, cache: "no-store" }),
    },
  });
}
