import { accountEnabled, isUuid, privateReply, readingRpc, sameOrigin, verifiedAccount } from "@/lib/reading-account";

export async function GET() {
  if (!accountEnabled()) return privateReply({ enabled: false, signedIn: false });
  try {
    const account = await verifiedAccount();
    return privateReply({ enabled: true, signedIn: Boolean(account) });
  } catch { return privateReply({ error: "로그인 상태를 확인하지 못했습니다." }, 503); }
}

export async function POST(request: Request) {
  if (!accountEnabled()) return privateReply({ error: "계정 저장 기능은 준비 중입니다." }, 503);
  if (!sameOrigin(request)) return privateReply({ error: "올바르지 않은 요청입니다." }, 403);
  try {
    const account = await verifiedAccount();
    if (!account) return privateReply({ error: "먼저 로그인해주세요." }, 401);
    const auth = "Bearer " + account.accessToken;
    const b = await request.json();
    if (b.action === "recent") return privateReply(await readingRpc("recent_readings_s18", {}, auth));
    if (b.action === "delete" && isUuid(b.documentId)) {
      const deleted = await readingRpc("delete_reading_s19", { p_document_id: b.documentId }, auth);
      return deleted === true ? privateReply({ deleted: true }) : privateReply({ error: "글을 삭제할 권한이 없습니다." }, 403);
    }
    if (!isUuid(b.sessionId) || !isUuid(b.documentId) || !isUuid(b.paragraphId) ||
        !Number.isSafeInteger(b.version) || b.version < 1 || b.version > 2147483647 ||
        typeof b.offset !== "number" || !Number.isFinite(b.offset) || b.offset < 0 || b.offset > 1)
      return privateReply({ error: "읽기 위치가 올바르지 않습니다." }, 400);
    const args = { p_session_id: b.sessionId, p_document_id: b.documentId, p_version: b.version,
      p_paragraph_id: b.paragraphId, p_offset: b.offset };
    if (b.action === "connect" && typeof b.tabToken === "string" && b.tabToken.length === 72) {
      const result = await readingRpc("connect_reading_s16", { ...args, p_tab_token: b.tabToken }, auth);
      return result?.connected ? privateReply({ connected: true }) : privateReply({ error: "현재 읽기 세션을 연결할 수 없습니다." }, 403);
    }
    if (b.action === "save") {
      const saved = await readingRpc("save_position_s17", args, auth);
      return saved === true ? privateReply({ saved: true }) : privateReply({ error: "읽기 위치를 저장할 수 없습니다." }, 409);
    }
    return privateReply({ error: "지원하지 않는 요청입니다." }, 400);
  } catch { return privateReply({ error: "계정 읽기 정보를 처리하지 못했습니다." }, 503); }
}
