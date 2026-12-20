import { readingAuthorization } from "@/lib/reading-account";
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isUuid = (value: unknown): value is string => typeof value === "string" && uuid.test(value);

function reply(body: unknown, status = 200) {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: Request) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) return reply({ error: "DB 연결 설정을 확인해주세요." }, 503);
  try {
    const { sessionId, tabToken, documentId, version, paragraphId, offset } = await request.json();
    if (!isUuid(sessionId) || !isUuid(documentId) || !isUuid(paragraphId) ||
        !Number.isSafeInteger(version) || version < 1 || version > 2147483647 ||
        (tabToken !== null && (typeof tabToken !== "string" || tabToken.length !== 72)) ||
        (tabToken !== null ? offset !== null : typeof offset !== "number" || !Number.isFinite(offset) || offset < 0 || offset > 1)) {
      return reply({ error: "유효하지 않은 문단 또는 세션입니다." }, 400);
    }
    const auth = await readingAuthorization(request, tabToken);
    const response = await fetch(new URL("/rest/v1/rpc/start_recovery_s4", url), {
      method: "POST",
      cache: "no-store",
      headers: { apikey: key, ...(auth ? { Authorization: auth } : {}), "Content-Type": "application/json" },
      body: JSON.stringify({ p_session_id: sessionId, p_tab_token: tabToken, p_document_id: documentId,
        p_version: version, p_paragraph_id: paragraphId, p_offset: offset }),
    });
    if (!response.ok) return reply({ error: "앞선 맥락을 불러오지 못했습니다. 다시 시도해주세요." }, 502);
    const result = await response.json();
    if (result === null) return reply({ error: "문단 또는 읽기 세션에 접근할 수 없습니다." }, 403);
    return reply(result);
  } catch {
    return reply({ error: "앞선 맥락을 불러오지 못했습니다." }, 502);
  }
}

