import { importReply as reply, previewImport } from "@/lib/import-preview";
import { MAX_DOCX_BYTES } from "@/lib/docx-limits";
import { parseDocx, DocxImportError } from "@/lib/docx-import";

export async function POST(request: Request) {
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
    return previewImport("docx", parsed);
  } catch {
    return reply({ error: "DOCX를 가져오지 못했습니다. 다시 시도해주세요." }, 400);
  }
}

