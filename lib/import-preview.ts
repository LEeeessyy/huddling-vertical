import { fromParagraphs } from "./content-blocks";
import { checkFidelity } from "./content-fidelity";

type Format = "url" | "pdf" | "docx" | "txt";
type Draft = {
  title: string;
  paragraphs: (string | { text: string; sourcePage: number })[];
  sourceUrl?: string;
};

export type ImportPreview = {
  status: "partial" | "unverifiable" | "ready";
  title: string;
  paragraphs: { text: string; sourcePage?: number }[];
  sourceUrl?: string;
  notice: string;
  confirmation?: string;
  textDifference?: { line: number };
};

const notices: Record<Format, string> = {
  url: "원문의 문단, 그림, 표, 링크, 출처 정보가 모두 남았는지 확인할 수 없습니다.",
  pdf: "원문의 페이지 순서, 공백, 그림, 표가 모두 남았는지 확인할 수 없습니다.",
  docx: "원문의 그림, 표, 서식과 본문이 모두 남았는지 확인할 수 없습니다.",
  txt: "글 전체가 저장 후에도 같은 내용과 순서로 표시되는지 아직 확인할 수 없습니다.",
};

export function importReply(body: object, status = 200) {
  return Response.json(status >= 400 ? { ...body, status: "failed" } : body,
    { status, headers: { "Cache-Control": "no-store" } });
}

export function previewImport(format: Format, draft: Draft, originalText?: string) {
  const paragraphs = draft.paragraphs.map(p => typeof p === "string" ? { text: p } : p);
  const result = fromParagraphs(paragraphs.map((p, i) => ({ ...p, id: String(i + 1), ordinal: i + 1 })));
  const report = checkFidelity(null, result);
  if (report.status === "failed") return importReply({ error: "미리 볼 본문을 찾지 못했습니다." }, 400);

  // TXT has an independent decoded source. The legacy parser exposes only lines.
  // Compare the line text and blank lines, without assuming a stored line separator.
  const lines = originalText?.split(/\r\n|\r|\n/);
  const mismatch = lines?.findIndex((line, i) => line !== paragraphs[i]?.text || /\t| {2,}/.test(line)) ?? -1;
  const lineEndingDifference = originalText?.indexOf("\r") ?? -1;
  const textDifference = lines && mismatch >= 0
    ? { line: mismatch + 1 }
    : lineEndingDifference >= 0
      ? { line: originalText!.slice(0, lineEndingDifference).split("\n").length }
      : undefined;
  const preview: ImportPreview = {
    status: textDifference ? "partial" : "unverifiable",
    title: draft.title, paragraphs, sourceUrl: draft.sourceUrl, notice: notices[format], textDifference,
  };
  return importReply(preview);
}
