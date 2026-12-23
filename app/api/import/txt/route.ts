import { importReply as reply, previewImport } from "@/lib/import-preview";
import { MAX_TXT_BYTES, decodeTxt, parseTxt } from "@/lib/txt-import";

import { sameOrigin } from "@/lib/reading-account";
import {
  canPreserveText, issueConfirmation, readConfirmation, storeConfirmedText, textImportAccount, textImportSettings,
} from "@/lib/verified-text-import";

export async function POST(request: Request) {
  // Reject cross-origin form submissions and cap bytes before parsing.
  // Browser fetch metadata reflects the public origin even if Next rewrites its internal URL.
  if (request.headers.get("sec-fetch-site") !== "same-origin" && !sameOrigin(request))
    return reply({ error: "유효하지 않은 요청입니다." }, 403);
  const declared = Number(request.headers.get("content-length"));
  if (declared > MAX_TXT_BYTES + 32_768) return reply({ error: "파일은 2MB 이하만 가능합니다." }, 413);
  try {
    if (!request.body) return reply({ error: "파일이 없습니다." }, 400);
    const reader = request.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      total += part.value.byteLength;
      if (total > MAX_TXT_BYTES + 32_768) {
        await reader.cancel();
        return reply({ error: "파일은 2MB 이하만 가능합니다." }, 413);
      }
      chunks.push(part.value);
    }
    const data = new Uint8Array(total);
    let at = 0;
    for (const chunk of chunks) { data.set(chunk, at); at += chunk.length; }
    const form = await new Response(data, { headers: { "Content-Type": request.headers.get("content-type") || "" } }).formData();
    const file = form.get("file");
    if (!(file instanceof File) || form.getAll("file").length !== 1 || form.get("rights") !== "yes")
      return reply({ error: "사용 권한이 있는 TXT 파일을 선택해주세요." }, 400);
    if (file.size > MAX_TXT_BYTES) return reply({ error: "파일은 2MB 이하만 가능합니다." }, 413);
    const bytes = new Uint8Array(await file.arrayBuffer());
    let parsed;
    try { parsed = parseTxt(bytes, file.name); }
    catch (error) { return reply({ error: error instanceof Error ? error.message : "파일을 읽지 못했습니다." }, 400); }
    const original = decodeTxt(bytes);
    const input = { ...parsed, original, measure: form.get("measure") === "yes" };
    const settings = textImportSettings();
    const eligible = canPreserveText(original, parsed.paragraphs);
    const confirmation = form.get("confirmation");
    if (confirmation !== null) {
      if (typeof confirmation !== "string" || form.getAll("confirmation").length !== 1 ||
          !eligible || !settings) return reply({ error: "미리보기를 다시 확인해 주세요." }, 409);
      try {
        const owner = await textImportAccount();
        const ticket = readConfirmation(settings.key, owner, input, confirmation);
        if (!ticket) return reply({ error: "미리보기가 만료됐거나 입력이 바뀌었습니다. 다시 확인해 주세요." }, 409);
        const reading = await storeConfirmedText(settings, owner, input, ticket);
        if (reading === null) return reply({ error: "이미 처리된 저장 요청입니다." }, 409);
        if (!reading?.document?.id || !reading.sessionId) throw new Error("Invalid reading");
        return reply({ ...reading, status: "success", accountOwned: owner !== null });
      } catch {
        return reply({ error: "저장 완료를 확인하지 못했습니다. 로그인한 경우 최근 읽은 글을 확인해 주세요." }, 502);
      }
    }
    if (eligible && settings) {
      const owner = await textImportAccount();
      return reply({
        status: "ready", title: parsed.title, paragraphs: parsed.paragraphs.map(text => ({ text })),
        notice: "원문과 미리보기의 내용과 순서가 같습니다. 저장할 때 다시 확인합니다.",
        confirmation: issueConfirmation(settings.key, owner, input),
      });
    }
    return previewImport("txt", parsed, original);
  } catch {
    return reply({ error: "파일을 가져오지 못했습니다. 다시 시도해주세요." }, 400);
  }
}

