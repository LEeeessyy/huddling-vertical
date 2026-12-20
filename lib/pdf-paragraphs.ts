/** Layout-only reconstruction for simple, left-to-right, single-column PDFs.
 * A PDF line is not a logical paragraph. Do not reorder or rewrite text.
 */
export type PdfLine = {
  text: string; x: number; end: number; y: number; height: number; sourcePage: number;
  /** Physical page bounds, when supplied by PDF.js. */
  pageBottom?: number;
  pageTop?: number;
};
export type PdfParagraph = { text: string; sourcePage: number };

export class PdfLayoutError extends Error {}

const sentenceEnd = /[.!?。！？…]["'”’」』)\]]?\s*$/u;
const hangul = /\p{Script=Hangul}/u;
const listMarker = /^(?:[•●▪◦‣∙]|[-–]\s|(?:\d+|[A-Za-z])[.)]\s|\(\d+\)\s)/u;
const numericFooter = /^(?:[-–]\s*)?\d{1,4}(?:\s*[-–])?$/u;

function quantile(values: number[], p: number) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.round((sorted.length - 1) * p)] ?? 0;
}

function pageStats(page: PdfLine[]) {
  const height = quantile(page.map(l => l.height), 0.5) || 1;
  const body = page.filter(l => l.height >= height * 0.8 && l.height <= height * 1.2);
  const left = quantile(body.map(l => l.x), 0.2);
  // With few lines, the longest body line is a better margin estimate than
  // selecting the second shortest. A percentile avoids single long outliers.
  const right = quantile(body.map(l => l.end), 0.9);
  const gaps = page.slice(1).flatMap((l, i) => {
    const prev = page[i];
    const gap = prev.y - l.y;
    return Math.abs(prev.height - l.height) <= height * 0.2 &&
      gap >= height * 0.75 && gap <= height * 2.2 ? [gap] : [];
  });
  return { height, left, right, gap: quantile(gaps, 0.35) || height * 1.2 };
}

function joinLines(previous: PdfLine, next: PdfLine, right: number) {
  // Preserve encoded whitespace at a continued line boundary. Do not remove
  // hyphens or other punctuation, even if they might be layout artifacts.
  const trailing = previous.text.match(/\s+$/u)?.[0] ?? "";
  const leading = next.text.match(/^\s+/u)?.[0] ?? "";
  if (trailing || leading) return trailing + leading;
  const a = previous.text.trimEnd(), b = next.text.trimStart();
  if (/[-‐‑]$/u.test(a)) return "";
  // Korean word wrapping may lack encoded spaces. Keep the established
  // full-width mid-word heuristic; without explicit whitespace this is
  // inherently ambiguous and the PDF import UI states that limitation.
  if (hangul.test(a.slice(-1)) && hangul.test(b[0] ?? "") &&
      right - previous.end <= previous.height * 0.75 && !sentenceEnd.test(a)) return "";
  return " ";
}

function isEdgeNumber(line: PdfLine) {
  return numericFooter.test(line.text.trim()) &&
    ((line.pageBottom !== undefined && line.y - line.pageBottom < line.height * 3) ||
      (line.pageTop !== undefined && line.pageTop - line.y < line.height * 3));
}

function canContinueAcrossPage(previous: PdfLine, next: PdfLine, prevStats: ReturnType<typeof pageStats>, stats: ReturnType<typeof pageStats>) {
  if (next.sourcePage !== previous.sourcePage + 1 || sentenceEnd.test(previous.text) ||
      prevStats.right - previous.end > previous.height * 1.5 ||
      Math.abs(next.x - stats.left) > stats.height * 0.85 ||
      Math.abs(previous.height - next.height) > Math.max(previous.height, next.height) * 0.2) return false;
  // Physical bounds are available for actual PDFs. Keep coordinate-only
  // fixtures compatible; when available, reject jumps between isolated blocks.
  if (previous.pageBottom !== undefined && previous.y - previous.pageBottom > previous.height * 12) return false;
  if (next.pageTop !== undefined && next.pageTop - next.y > next.height * 12) return false;
  return !isEdgeNumber(previous) && !isEdgeNumber(next);
}

export function reconstructPdfParagraphs(pages: PdfLine[][]): PdfParagraph[] {
  const result: PdfParagraph[] = [];
  let previous: PdfLine | undefined;
  let prevStats: ReturnType<typeof pageStats> | undefined;
  let listIndent: number | undefined;
  let previousHeading = false;

  for (const page of pages) {
    if (!page.length) continue;
    const stats = pageStats(page);
    for (let i = 0; i < page.length; i++) {
      const line = page[i];
      const text = line.text.trim();
      if (!text) continue;

      const crossPage = previous !== undefined && previous.sourcePage !== line.sourcePage;
      if (previous && !crossPage && previous.y - line.y <= previous.height * 0.25) {
        // A second block at the same baseline or a jump back up the page is
        // not safe to interpret in reading order. Never sort or merge it.
        throw new PdfLayoutError("다단 또는 복잡한 PDF 레이아웃의 읽기 순서를 정확히 복원하기 어렵습니다.");
      }
      const startsList = listMarker.test(text);
      const heading = line.height > stats.height * 1.2;
      let separate = !previous || !prevStats || startsList || isEdgeNumber(line);
      if (previous && prevStats && !separate) {
        const gap = previous.y - line.y;
        const changedSize = Math.abs(line.height - previous.height) > Math.max(line.height, previous.height) * 0.2;
        const shortPrevious = prevStats.right - previous.end > previous.height * 1.5;
        const indent = line.x > stats.left + stats.height * 0.85 && line.x > previous.x + stats.height * 0.65;
        const hangingList = listIndent !== undefined && line.x > listIndent + stats.height * 0.5;
        const listEnded = listIndent !== undefined && previous.x > listIndent + stats.height * 0.5 &&
          line.x <= listIndent + stats.height * 0.5;
        if (crossPage) {
          separate = heading || previousHeading || listIndent !== undefined ||
            !canContinueAcrossPage(previous, line, prevStats, stats);
        } else {
          separate = changedSize || heading !== previousHeading || isEdgeNumber(previous) ||
            gap > Math.max(stats.gap * 1.45, Math.max(stats.height, line.height, previous.height) * 1.45) ||
            listEnded ||
            (indent && !hangingList) ||
            (shortPrevious && sentenceEnd.test(previous.text) && !hangingList) ||
            (shortPrevious && line.x < previous.x - stats.height * 0.85 && !hangingList);
        }
      }

      const last = result.at(-1);
      if (separate || !previous || !prevStats || !last) {
        result.push({ text, sourcePage: line.sourcePage });
        listIndent = startsList ? line.x : undefined;
      } else {
        last.text += joinLines(previous, line, prevStats.right) + text;
      }
      previous = line;
      prevStats = stats;
      previousHeading = heading;
    }
  }
  return result;
}
