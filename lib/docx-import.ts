import { crc32 } from "node:zlib";
import { fromBufferPromise } from "yauzl";
import { SaxesParser, type SaxesTagNS } from "saxes";
import { MAX_DOCX_BYTES } from "./docx-limits";
import { MAX_PARAGRAPHS, MAX_PARAGRAPH_BYTES, MAX_TXT_BYTES } from "./txt-import";

export class DocxImportError extends Error {}
const invalid = "손상되었거나 지원하지 않는 문서입니다. 일반 DOCX 파일을 선택해주세요.";
const macro = "매크로가 포함된 문서는 가져올 수 없습니다.";
const oversized = "압축을 푼 문서가 너무 큽니다. 20MB 이하의 문서를 선택해주세요.";
const types = "[Content_Types].xml";
const main = "word/document.xml";
const core = "docProps/core.xml";
const rootRels = "_rels/.rels";
const word = new Set(["http://schemas.openxmlformats.org/wordprocessingml/2006/main", "http://purl.oclc.org/ooxml/wordprocessingml/main"]);

function xml(data: Buffer, open: (tag: SaxesTagNS, depth: number) => void,
  text?: (value: string) => void, close?: (tag: SaxesTagNS) => void) {
  const parser = new SaxesParser({ xmlns: true });
  let depth = 0;
  parser.on("doctype", () => { throw new DocxImportError(invalid); });
  parser.on("opentag", tag => {
    if (++depth > 128) throw new DocxImportError(invalid);
    open(tag, depth);
  });
  parser.on("closetag", tag => { close?.(tag); depth--; });
  if (text) { parser.on("text", text); parser.on("cdata", text); }
  const encoding = data[0] === 255 ? "utf-16le" : data[0] === 254 ? "utf-16be" : "utf-8";
  parser.write(new TextDecoder(encoding, { fatal: true }).decode(data)).close();
}

async function unpack(bytes: Uint8Array) {
  const zip = await fromBufferPromise(Buffer.from(bytes), { strictFileNames: true, validateEntrySizes: true });
  const seen = new Set<string>();
  let expanded = 0, hasMain = false, hasRelation = false;
  let document: Buffer | undefined, metadata: Buffer | undefined;
  try {
    if (zip.entryCount > 512) throw new DocxImportError("문서에 포함된 파일이 너무 많습니다.");
    for await (const entry of zip.eachEntry()) {
      const name = entry.fileName;
      const key = decodeURIComponent(name).toLowerCase();
      if (/vbaproject|vbadata|\.docm$|\.dotm$/.test(key)) throw new DocxImportError(macro);
      if (seen.has(key) || entry.isEncrypted() || !entry.canDecodeFileData()) throw new DocxImportError(invalid);
      seen.add(key);
      if (expanded + entry.uncompressedSize > 20_000_000) throw new DocxImportError(oversized);
      const header = await zip.readLocalFileHeaderPromise(entry);
      if (!header.fileName.equals(entry.fileNameRaw) || header.compressionMethod !== entry.compressionMethod ||
        (header.generalPurposeBitFlag & 1)) throw new DocxImportError(invalid);
      const keep = name === types || name === main || name === core || key.endsWith(".rels");
      const chunks: Buffer[] = [];
      let checksum = 0, size = 0;
      // Check the actual output length and CRC even for media that we discard.
      for await (const chunk of await zip.openReadStreamPromise(entry)) {
        expanded += chunk.length;
        size += chunk.length;
        if (expanded > 20_000_000) throw new DocxImportError(oversized);
        checksum = crc32(chunk, checksum);
        if (keep) chunks.push(chunk);
      }
      if (size !== entry.uncompressedSize || checksum !== entry.crc32) throw new DocxImportError(invalid);
      if (!keep) continue;
      const data = Buffer.concat(chunks);
      if (name === main) document = data;
      else if (name === core) metadata = data;
      else xml(data, (tag, depth) => {
        const attrs = tag.attributes;
        const kind = attrs.ContentType?.value || attrs.Type?.value || "";
        if (/macroenabled|vbaproject|vbadata/i.test(kind)) throw new DocxImportError(macro);
        if (depth !== 2) return;
        if (name === types && tag.local === "Override" && tag.uri === "http://schemas.openxmlformats.org/package/2006/content-types" &&
          attrs.PartName?.value === "/" + main && kind === "application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml") hasMain = true;
        if (name === rootRels && tag.local === "Relationship" && tag.uri === "http://schemas.openxmlformats.org/package/2006/relationships" &&
          /^http:\/\/(schemas\.openxmlformats\.org\/officeDocument\/2006|purl\.oclc\.org\/ooxml\/officeDocument)\/relationships\/officeDocument$/.test(kind) &&
          attrs.TargetMode?.value !== "External" && attrs.Target?.value.replace(/^\//, "") === main) hasRelation = true;
      });
    }
  } finally { zip.close(); }
  if (!document || !hasMain || !hasRelation) throw new DocxImportError(invalid);
  return { document, metadata };
}

export async function parseDocx(bytes: Uint8Array, name: string) {
  if (/\.(docm|dotm)$/i.test(name)) throw new DocxImportError(macro);
  if (!/\.docx$/i.test(name) || bytes.length > MAX_DOCX_BYTES || Buffer.from(bytes.subarray(0, 4)).toString("hex") !== "504b0304")
    throw new DocxImportError(invalid);
  try {
    const { document, metadata } = await unpack(bytes);
    let title = "", inTitle = false;
    if (metadata) xml(metadata, tag => {
      inTitle = tag.uri === "http://purl.org/dc/elements/1.1/" && tag.local === "title";
    }, value => { if (inTitle) title += value; }, () => { inTitle = false; });
    const paragraphs: string[] = [];
    let body = false, inText = false, skipped = 0, styled = false;
    let line: string | null = null;
    xml(document, (tag, depth) => {
      if (depth === 1 && (!word.has(tag.uri) || tag.local !== "document")) throw new DocxImportError(invalid);
      if (skipped) { skipped++; return; }
      if (!word.has(tag.uri)) return;
      const key = tag.local;
      if (depth === 2 && key === "body") body = true;
      if (!body) return;
      if (["del", "moveFrom", "drawing", "pict", "object"].includes(key)) { skipped++; return; }
      if (key === "p") { line = ""; styled = false; }
      if (line === null) return;
      if (key === "pStyle") styled = Object.values(tag.attributes).some(a => a.local === "val" && /^(Title|제목)$/i.test(a.value));
      if (key === "t") inText = true;
      if (key === "tab" || key === "br" || key === "cr") line += " ";
    }, value => { if (inText && !skipped && line !== null) line += value; }, tag => {
      if (skipped) { skipped--; return; }
      if (!word.has(tag.uri)) return;
      if (tag.local === "body") body = false;
      if (tag.local === "t") inText = false;
      if (tag.local !== "p" || line === null) return;
      const content = line.trim();
      line = null;
      if (!content) return;
      if (Buffer.byteLength(content) > MAX_PARAGRAPH_BYTES || paragraphs.length >= MAX_PARAGRAPHS)
        throw new DocxImportError("문단 길이나 문단 수가 읽기 제한을 초과했습니다.");
      if (styled && !paragraphs.length && !title.trim()) title = content;
      paragraphs.push(content);
    });
    if (!paragraphs.length) throw new DocxImportError("본문에서 읽을 텍스트를 찾지 못했습니다.");
    if (Buffer.byteLength(JSON.stringify(paragraphs)) > MAX_TXT_BYTES) throw new DocxImportError("추출한 원문이 2MB를 초과했습니다.");
    title = (title.trim() || name.replace(/\.docx$/i, "")).replace(/[\u0000-\u001f\u007f]/g, "").trim();
    return { title: Array.from(title).slice(0, 150).join("") || "DOCX 원문", paragraphs };
  } catch (error) {
    if (error instanceof DocxImportError) throw error;
    throw new DocxImportError(invalid);
  }
}
