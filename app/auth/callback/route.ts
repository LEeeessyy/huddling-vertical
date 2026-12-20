import type { NextRequest } from "next/server";
import { accountEnabled } from "@/lib/reading-account";
import { finishReauth } from "@/lib/account-reauth";
import { createAuthClient } from "@/lib/supabase-auth";

function finish(success: boolean, reauthenticated = false) {
  return new Response(null, {
    status: 303,
    headers: {
      Location: reauthenticated ? "/account?reauth=1" : success ? "/login" : "/login?error=link",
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
    if (!error && data.session && accountEnabled() && await finishReauth(data.session.user.id,data.session.access_token)) return finish(true,true);
    return finish(!error && Boolean(data.session));
  } catch {
    return finish(false);
  }
}

