import { readingAuthorization } from "@/lib/reading-account";
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function reply(body: unknown, status = 200) {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: Request) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) return reply({ error: "DB 연결 설정을 확인해주세요." }, 503);
  try {
    const { sessionId, tabToken, version, action } = await request.json();
    if (typeof sessionId !== "string" || !uuid.test(sessionId) ||
        (tabToken !== null && (typeof tabToken !== "string" || tabToken.length !== 72)) ||
        version !== "1" || !["grant", "decline", "withdraw", "test"].includes(action)) {
      return reply({ error: "유효하지 않은 요청입니다." }, 400);
    }
    const auth = await readingAuthorization(request, tabToken);
    const response = await fetch(new URL("/rest/v1/rpc/measurement_s3", url), {
      method: "POST",
      cache: "no-store",
      headers: { apikey: key, ...(auth ? { Authorization: auth } : {}), "Content-Type": "application/json" },
      body: JSON.stringify({ p_session_id: sessionId, p_tab_token: tabToken, p_version: version, p_action: action }),
    });
    if (!response.ok) return reply({ error: "측정 설정을 처리하지 못했습니다. 다시 시도해주세요." }, 502);
    const result = await response.json();
    if (result === null) return reply({ error: "읽기 세션 접근 권한이 없습니다." }, 403);
    return reply(result);
  } catch {
    return reply({ error: "측정 설정을 처리하지 못했습니다." }, 502);
  }
}

