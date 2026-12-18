/** Reconstruct simple, single-column PDF text without changing its characters.
 * PDF lines are layout units, not logical paragraphs. Geometry is heuristic:
 * preserve explicit spaces, avoid joining across unclear boundaries.
 */
export type PdfLine = { text: string; x: number; end: number; y: number; height: number; sourcePage: number };
export type PdfParagraph = { text: string; sourcePage: number };

const percentile = (values: number[], p: number) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor((sorted.length - 1) * p)] ?? 0;
};
const sentenceEnd = /[.!?。！？…]["'”’」』)\]]?\s*$/u;
const hangul = /\p{Script=Hangul}/u;

function joinLines(previous: PdfLine, next: PdfLine, right: number) {
  const a = previous.text.trimEnd(), b = next.text.trimStart();
  if (/\s$/u.test(previous.text) || /^\s/u.test(next.text)) return " ";
  if (/[-‐‑]$/u.test(a)) return ""; // preserve a real hyphen, never delete it
  // Hangul syllables may wrap mid-word. Only join tightly at the right margin;
  // elsewhere a separator is safer. PDF does not always encode word spaces.
  if (hangul.test(a.slice(-1)) && hangul.test(b[0] ?? "") &&
      right - previous.end <= previous.height * 0.75 && !sentenceEnd.test(a)) return "";
  return " ";
}

export function reconstructPdfParagraphs(pages: PdfLine[][]): PdfParagraph[] {
  const result: PdfParagraph[] = [];
  let previous: PdfLine | undefined;
  let previousRight = 0;
  let previousBodyHeight = 0;
  for (const page of pages) {
    if (!page.length) continue;
    const bodyHeight = percentile(page.map(line => line.height), 0.5) || 1;
    const body = page.filter(line => line.height >= bodyHeight * 0.8 && line.height <= bodyHeight * 1.2);
    const left = percentile(body.map(line => line.x), 0.2);
    const right = percentile(body.map(line => line.end), 0.9);
    const gaps = page.slice(1).map((line, i) => page[i].y - line.y)
      .filter(gap => gap >= bodyHeight * 0.75 && gap <= bodyHeight * 2.2);
    const normalGap = percentile(gaps, 0.35) || bodyHeight * 1.2;
    for (let i = 0; i < page.length; i++) {
      const line = page[i];
      const text = line.text.trim();
      if (!text) continue;
      const last = result.at(-1);
      const crossPage = previous && previous.sourcePage !== line.sourcePage;
      const heading = line.height > bodyHeight * 1.2 || (previous && previous.height > previousBodyHeight * 1.2);
      const changedSize = previous && Math.abs(line.height - previous.height) > Math.max(line.height, previous.height) * 0.2;
      const indent = line.x > left + bodyHeight * 0.85 && previous && line.x > previous.x + bodyHeight * 0.65;
      const previousShort = previous && previousRight - previous.end > previous.height * 2;
      const listStart = /^(?:[•●▪◦]|[-–]\s|\d+[.)]\s)/u.test(text);
      let separate = !previous || !last || Boolean(heading || changedSize || indent || listStart);
      if (previous && !separate) {
        if (crossPage) {
          // A full-width unfinished line at page end can continue onto the next page.
          separate = Boolean(previousShort || sentenceEnd.test(previous.text) ||
            Math.abs(line.x - left) > bodyHeight * 0.85);
        } else {
          const gap = previous.y - line.y;
          separate = gap <= 0 || gap > Math.max(normalGap * 1.45, bodyHeight * 1.45) ||
            Boolean(previousShort && sentenceEnd.test(previous.text)) ||
            Boolean(previousShort && line.x < previous.x - bodyHeight * 0.85);
        }
      }
      if (separate || !previous || !last) result.push({ text, sourcePage: line.sourcePage });
      else last.text += joinLines(previous, line, previousRight) + text;
      previous = line;
      previousRight = right;
      previousBodyHeight = bodyHeight;
    }
  }
  return result;
}
