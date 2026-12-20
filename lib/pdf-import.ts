import path from "node:path";
import { existsSync } from "node:fs";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { PdfLayoutError, reconstructPdfParagraphs, type PdfLine } from "./pdf-paragraphs";
import { MAX_PDF_BYTES, MAX_PDF_PAGES } from "./pdf-limits";
import { MAX_PARAGRAPHS, MAX_PARAGRAPH_BYTES, MAX_TXT_BYTES } from "./txt-import";

export class PdfImportError extends Error {}

const encoder = new TextEncoder();

// PDF.js receives bytes only; it never loads a user-controlled URL or renders a PDF.
export async function parsePdf(bytes: Uint8Array, name: string) {
  if (!/\.pdf$/i.test(name) || bytes.byteLength < 8 || bytes.byteLength > MAX_PDF_BYTES ||
    !/^%PDF-[12]\.\d/.test(new TextDecoder("ascii").decode(bytes.subarray(0, 8)))) {
    throw new PdfImportError("4MB 이하의 올바른 PDF 파일을 선택해주세요.");
  }
  // Resolve real filesystem paths at runtime so bundlers cannot substitute module IDs.
  const bundled = path.join(process.cwd(), "node_modules", "pdfjs-dist");
  const root = existsSync(path.join(bundled, "cmaps")) ? bundled :
    path.dirname(process.getBuiltinModule("module").createRequire(path.join(process.cwd(), "package.json")).resolve("pdfjs-dist/package.json"));
  const task = getDocument({
    data: bytes,
    cMapUrl: path.join(root, "cmaps") + path.sep,
    cMapPacked: true,
    standardFontDataUrl: path.join(root, "standard_fonts") + path.sep,
    wasmUrl: path.join(root, "wasm") + path.sep,
    useSystemFonts: false,
    stopAtErrors: true,
    useWasm: false,
  });
  const pages: PdfLine[][] = [];
  let lineCount = 0;
  let totalBytes = 0;
  const stopAt = Date.now() + 20_000;
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    void task.destroy().catch(() => {});
  }, 20_000);
  try {
    const doc = await task.promise;
    if (await doc.getPermissions() !== null) throw new PdfImportError("암호화되거나 보호된 PDF는 가져올 수 없습니다.");
    if (doc.numPages < 1 || doc.numPages > MAX_PDF_PAGES) throw new PdfImportError("PDF는 최대 50페이지까지 가져올 수 있습니다.");
    for (let pageNo = 1; pageNo <= doc.numPages; pageNo++) {
      if (Date.now() > stopAt) throw new PdfImportError("PDF 추출 시간이 초과됐습니다.");
      const page = await doc.getPage(pageNo);
      // Do not ask PDF.js to normalize Unicode characters (e.g. ligatures).
      const stream = page.streamTextContent({ disableNormalization: true });
      const [, pageBottom, , pageTop] = page.view;
      const reader = stream.getReader();
      const lines: PdfLine[] = [];
      let line = "";
      let previousY: number | undefined;
      let previousEnd: number | undefined;
      let startX = 0;
      let lineHeight = 1;
      function flush() {
        const text = line;
        const y = previousY, end = previousEnd, x = startX, height = lineHeight;
        line = "";
        previousY = undefined;
        previousEnd = undefined;
        lineHeight = 1;
        if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\uFFFD]/u.test(text)) {
          throw new PdfImportError("문자를 정확히 추출할 수 없습니다. 다른 형식의 원문을 이용해주세요.");
        }
        if (!text.trim() || y === undefined || end === undefined) return;
        const size = encoder.encode(text).length;
        totalBytes += size;
        if (size > MAX_PARAGRAPH_BYTES || ++lineCount > 30_000 || totalBytes > MAX_TXT_BYTES) {
          throw new PdfImportError("추출한 원문이 읽기 분량 제한을 초과했습니다.");
        }
        lines.push({ text, x, end, y, height, sourcePage: pageNo, pageBottom, pageTop });
      }
      try {
        while (true) {
          const chunk = await reader.read();
          if (chunk.done) break;
          if (Date.now() > stopAt) throw new PdfImportError("PDF 추출 시간이 초과됐습니다.");
          for (const item of chunk.value.items) {
            if (!("str" in item)) continue;
            const x = item.transform[4];
            const y = item.transform[5];
            if (!item.str) { if (item.hasEOL) flush(); continue; }
            const height = Math.max(1, Math.abs(item.height), Math.abs(item.transform[3]));
            if (![x, y, height, item.width].every(Number.isFinite) || item.width < 0 ||
                Math.abs(item.transform[1]) > height * 0.2 || Math.abs(item.transform[2]) > height * 0.2) {
              throw new PdfImportError("복잡한 PDF 레이아웃의 문단을 안전하게 복원할 수 없습니다.");
            }
            if (previousY !== undefined && Math.abs(y - previousY) > height * 0.6) flush();
            // PDF.js may emit a single synthetic space with the entire
            // column gap as its width. Checking only the next item's x
            // misses that gap because the space advances previousEnd.
            const sameLineGap = previousEnd !== undefined && x - previousEnd > height * 6;
            const wideSpace = /^\s+$/u.test(item.str) && item.width > Math.max(height, lineHeight) * 6;
            if (sameLineGap || wideSpace) {
              throw new PdfImportError("다단 또는 표가 포함된 PDF는 문단을 정확히 복원하기 어렵습니다.");
            }
            if (previousY === undefined) startX = x;
            lineHeight = Math.max(lineHeight, height);
            if (line && previousEnd !== undefined && x - previousEnd > height * 0.15 &&
              !/\s$/.test(line) && !/^\s/.test(item.str)) line += " ";
            line += item.str;
            if (line.length > MAX_PARAGRAPH_BYTES || encoder.encode(line).length > MAX_PARAGRAPH_BYTES) {
              throw new PdfImportError("추출한 원문이 읽기 분량 제한을 초과했습니다.");
            }
            previousY = y;
            previousEnd = x + item.width;
            if (item.hasEOL) flush();
          }
        }
        flush();
      } finally {
        // Let the owning loading task destroy the stream on failure. Canceling
        // here can race a PDF.js close message and close the controller twice.
        reader.releaseLock();
        page.cleanup();
      }
      // Reject incomplete text extraction rather than silently omitting image-only pages.
      if (!lines.length) {
        throw new PdfImportError(`${pageNo}페이지에서 읽을 텍스트를 찾지 못했습니다. 스캔본은 지원하지 않습니다.`);
      }
      pages.push(lines);
    }
    const paragraphs = reconstructPdfParagraphs(pages);
    // A paragraph boundary may change whitespace, never the non-whitespace
    // character stream or its order. Fail closed on unexpected reconstruction.
    const original = pages.flatMap(lines => lines.map(line => line.text)).join("").replace(/\s/gu, "");
    const reconstructed = paragraphs.map(paragraph => paragraph.text).join("").replace(/\s/gu, "");
    if (original !== reconstructed) {
      throw new PdfImportError("원문 문자와 순서를 정확히 보존할 수 없습니다. 다른 형식의 원문을 이용해주세요.");
    }
    if (!paragraphs.length || paragraphs.length > MAX_PARAGRAPHS ||
        paragraphs.some(p => encoder.encode(p.text).length > MAX_PARAGRAPH_BYTES) ||
        encoder.encode(JSON.stringify(paragraphs)).length > MAX_TXT_BYTES) throw new PdfImportError("추출한 원문이 읽기 분량 제한을 초과했습니다.");
    const title = name.replace(/\.pdf$/i, "").replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 150) || "PDF 원문";
    return { title, paragraphs };
  } catch (error) {
    if (timedOut) throw new PdfImportError("PDF 추출 시간이 초과됐습니다.");
    if (error instanceof PdfImportError) throw error;
    if (error instanceof PdfLayoutError) throw new PdfImportError(error.message);
    if (error instanceof Error && error.name === "PasswordException") throw new PdfImportError("암호화된 PDF는 가져올 수 없습니다.");
    throw new PdfImportError("PDF 원문을 추출하지 못했습니다. 손상되거나 지원되지 않는 PDF인지 확인해주세요.");
  } finally {
    clearTimeout(timer);
    await task.destroy().catch(() => {});
  }
}


