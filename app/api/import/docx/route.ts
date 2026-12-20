import { readingAuthorization, accountEnabled } from "@/lib/reading-account";
import { MAX_DOCX_BYTES } from "@/lib/docx-limits";
import { parseDocx, DocxImportError } from "@/lib/docx-import";

function reply(body: unknown, status = 200) {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: Request) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) return reply({ error: "DB 연결 설정을 확인해주세요." }, 503);
  if (request.headers.get("sec-fetch-site") === "cross-site") return reply({ error: "유효하지 않은 요청입니다." }, 403);
  const limit = MAX_DOCX_BYTES + 32_768;
  if (Number(request.headers.get("content-length")) > limit) return reply({ error: "DOCX 파일은 4MB 이하만 가능합니다." }, 413);
  try {
    if (!request.body) return reply({ error: "파일을 선택해주세요." }, 400);
    const reader = request.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      total += chunk.value.byteLength;
      if (total > limit) {
        await reader.cancel();
        return reply({ error: "DOCX 파일은 4MB 이하만 가능합니다." }, 413);
      }
      chunks.push(chunk.value);
    }
    const data = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) { data.set(chunk, offset); offset += chunk.length; }
    const form = await new Response(data, { headers: { "Content-Type": request.headers.get("content-type") || "" } }).formData();
    const file = form.get("file");
    if (!(file instanceof File) || form.getAll("file").length !== 1 || form.get("rights") !== "yes") {
      return reply({ error: "사용 권한이 있는 DOCX 파일을 선택해주세요." }, 400);
    }
    if (file.size > MAX_DOCX_BYTES) return reply({ error: "DOCX 파일은 4MB 이하만 가능합니다." }, 413);
    let parsed;
    try { parsed = await parseDocx(new Uint8Array(await file.arrayBuffer()), file.name); }
    catch (error) { return reply({ error: error instanceof DocxImportError ? error.message : "DOCX 원문을 추출하지 못했습니다." }, 400); }
    // Raw uploaded bytes are kept in request memory only; only extracted text is stored.
    const auth = await readingAuthorization(request);
    const response = await fetch(new URL("/rest/v1/rpc/import_docx_s13", url), {
      method: "POST", cache: "no-store", signal: AbortSignal.timeout(12_000),
      headers: { apikey: key, ...(auth ? { Authorization: auth } : {}), "Content-Type": "application/json" },
      body: JSON.stringify({ p_title: parsed.title, p_paragraphs: parsed.paragraphs, p_measure: form.get("measure") === "yes" }),
    });
    if (!response.ok) return reply({ error: "원문 저장을 완료하지 못했습니다." }, 502);
    const reading = await response.json();
    if (!reading?.document?.id) return reply({ error: "원문 저장을 완료하지 못했습니다." }, 502);
    return reply({ ...reading, accountOwned: accountEnabled() && Boolean(auth) && reading.tabToken === null });
  } catch {
    return reply({ error: "DOCX를 가져오지 못했습니다. 다시 시도해주세요." }, 400);
  }
}

