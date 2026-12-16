import type { NextRequest } from "next/server";
import { createAuthClient } from "@/lib/supabase-auth";

function finish(success: boolean) {
  return new Response(null, {
    status: 303,
    headers: {
      Location: success ? "/login" : "/login?error=link",
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
    },
  });
}

export async function GET(request: NextRequest) {
  const code = request.nextUrl.searchParams.get("code");
  if (!code || code.length > 2048) return finish(false);
  try {
    const supabase = await createAuthClient();
    const { data, error } = await supabase.auth.exchangeCodeForSession(code);
    return finish(!error && Boolean(data.session));
  } catch {
    return finish(false);
  }
}
