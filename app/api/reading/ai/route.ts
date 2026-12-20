import { isUuid, privateReply, readingAuthorization, readingRpc, sameOrigin } from "@/lib/reading-account";

export async function POST(request: Request) {
  if (!sameOrigin(request)) return privateReply({ error: "올바르지 않은 요청입니다." }, 403);
  try {
    const b = await request.json();
    if (!isUuid(b.sessionId) || (b.tabToken !== null && (typeof b.tabToken !== "string" || b.tabToken.length !== 72)))
      return privateReply({ error: "세션을 확인해주세요." }, 400);
    const auth = await readingAuthorization(request, b.tabToken);
    const base = { p_session_id: b.sessionId, p_tab_token: b.tabToken };
    if (["status","decline","withdraw","grant"].includes(b.action)) {
      const result = await readingRpc("ai_choice_s14", { ...base, p_action: b.action }, auth);
      return result === null ? privateReply({ error: "세션 접근 권한이 없습니다." }, 403) : privateReply(result);
    }
    if (b.action === "recommend" && [b.documentId,b.originId,b.attemptId].every(isUuid) &&
        Number.isSafeInteger(b.version) && b.version > 0 && b.version <= 2147483647 &&
        typeof b.proof === "string" && /^[a-f0-9]{64}$/.test(b.proof)) {
      const result = await readingRpc("ai_recommend_s15", { ...base, p_document_id: b.documentId,
        p_version: b.version, p_origin_id: b.originId, p_attempt_id: b.attemptId, p_proof: b.proof }, auth);
      return result === null ? privateReply({ error: "세션 접근 권한이 없습니다." }, 403) : privateReply(result);
    }
    return privateReply({ error: "지원하지 않는 요청입니다." }, 400);
  } catch { return privateReply({ error: "AI 추천은 준비 중이며 외부 전송은 차단되어 있습니다." }, 503); }
}
