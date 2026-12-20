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
    const { sessionId, tabToken, documentId, version, originId, attemptId, proof, action } = await request.json();
    if (![sessionId, documentId, originId, attemptId].every(isUuid) ||
        !Number.isSafeInteger(version) || version < 1 || version > 2147483647 ||
        (tabToken !== null && (typeof tabToken !== "string" || tabToken.length !== 72)) ||
        typeof proof !== "string" || !/^[a-f0-9]{64}$/.test(proof) ||
        !["attempt", "success", "fail", "cancel"].includes(action)) {
      return reply({ error: "유효하지 않은 복귀 요청입니다." }, 400);
    }
    const auth = await readingAuthorization(request, tabToken);
    const response = await fetch(new URL("/rest/v1/rpc/return_recovery_s6", url), {
      method: "POST", cache: "no-store",
      headers: { apikey: key, ...(auth ? { Authorization: auth } : {}), "Content-Type": "application/json" },
      body: JSON.stringify({ p_session_id: sessionId, p_tab_token: tabToken, p_document_id: documentId,
        p_version: version, p_origin_id: originId, p_attempt_id: attemptId, p_proof: proof, p_action: action }),
    });
    if (!response.ok) return reply({ error: "복귀 요청을 처리하지 못했습니다. 다시 시도해주세요." }, 502);
    const result = await response.json();
    if (result === null) return reply({ error: "해당 복귀 위치 또는 세션에 접근할 수 없습니다." }, 403);
    return reply(result);
  } catch {
    return reply({ error: "복귀 요청을 처리하지 못했습니다." }, 502);
  }
}

