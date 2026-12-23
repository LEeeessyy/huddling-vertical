export const MAX_TXT_BYTES = 2_000_000;
export const MAX_PARAGRAPHS = 2000;
export const MAX_PARAGRAPH_BYTES = 20_000;

export function parseTxt(bytes: Uint8Array, name: string): { title: string; paragraphs: string[] } {
  if (!/\.txt$/i.test(name)) throw new Error("TXT 파일만 선택할 수 있습니다.");
  if (!bytes.length || bytes.length > MAX_TXT_BYTES) throw new Error("비어 있거나 2MB를 초과하는 파일입니다.");
  const text = decodeTxt(bytes);
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(text) ||
      /^\s*(?:%PDF-|PK\u0003\u0004|<!doctype\s+html|<html\b|<\?xml\b)/i.test(text)) {
    throw new Error("일반 텍스트 파일이 아닙니다.");
  }
  const paragraphs = text.split(/\r\n|\r|\n/).map(line => line.trim()).filter(Boolean);
  const encoder = new TextEncoder();
  if (!paragraphs.length || paragraphs.length > MAX_PARAGRAPHS ||
      paragraphs.some(line => encoder.encode(line).length > MAX_PARAGRAPH_BYTES) ||
      encoder.encode(JSON.stringify(paragraphs)).length > MAX_TXT_BYTES) {
    throw new Error("읽을 텍스트가 없거나 문서 분량 제한을 초과했습니다.");
  }
  const title = name.replace(/\.txt$/i, "").replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 150) || "TXT 원문";
  return { title, paragraphs };
}

export function decodeTxt(bytes: Uint8Array): string {
  try {
    const utf16 = bytes[0] === 0xff && bytes[1] === 0xfe ? "utf-16le"
      : bytes[0] === 0xfe && bytes[1] === 0xff ? "utf-16be" : "utf-8";
    return new TextDecoder(utf16, { fatal: true }).decode(bytes);
  } catch {
    throw new Error("UTF-8 또는 BOM이 있는 UTF-16 텍스트 파일을 선택해주세요.");
  }
}
