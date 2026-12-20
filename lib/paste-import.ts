import { MAX_TXT_BYTES, parseTxt } from "./txt-import";

/** Reuse the TXT import protocol without requiring a user-created file. */
export function createPastedTextForm(title: string, text: string, rights: boolean, measure: boolean): FormData {
  if (!rights) throw new Error("읽고 사용할 권한이 있는 글인지 확인해주세요.");
  if (!text.trim()) throw new Error("읽을 본문을 붙여넣어 주세요.");
  const bytes = new TextEncoder().encode(text);
  if (bytes.byteLength > MAX_TXT_BYTES) throw new Error("본문은 2MB 이하만 가능합니다.");
  const cleanTitle = title.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 150) || "붙여넣은 원문";
  // Validate with the same rules as the server, including paragraph and total limits.
  const name = cleanTitle + ".txt";
  parseTxt(bytes, name);
  const form = new FormData();
  form.append("file", new File([bytes], name, { type: "text/plain;charset=utf-8" }));
  form.set("rights", "yes");
  if (measure) form.set("measure", "yes");
  return form;
}
