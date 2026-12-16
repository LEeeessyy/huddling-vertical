import { createAuthClient } from "@/lib/supabase-auth";

const headers = { "Cache-Control": "private, no-store", Vary: "Cookie" };

export async function GET() {
  try {
    const supabase = await createAuthClient();
    const { data, error } = await supabase.auth.getUser();
    if (error && error.name !== "AuthSessionMissingError" && error.status !== 401 && error.status !== 403) {
      return Response.json({ email: null }, { status: 503, headers });
    }
    return Response.json({ email: data.user?.email ?? null }, { headers });
  } catch {
    return Response.json({ email: null }, { status: 503, headers });
  }
}
