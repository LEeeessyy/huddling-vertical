// Keep short dialogue and unpunctuated prose. Only skip recognizable labels.
const pageNumber = /^(?:[-–—·]\s*)?(?:(?:pdf|page|p\.?)\s*)?\d{1,4}(?:\s*(?:\/|of)\s*\d{1,4})?\s*(?:쪽|페이지|[-–—·])?$/i;
const keywords = /^(?:주요\s*어|주제어|핵심\s*어|키워드|색인어|key\s*words?)\s*(?:[:：]|$)/i;
const section = /^(?:초록|국문초록|요약|목차|서론|들어가며|본론|결론|마치며|참고문헌|부록|이론적배경|연구(?:배경|목적|문제|방법|결과|가설)|논의및결론|예비조사|본조사|피험자|측정도구|자료분석|이용동기|혜택및손실요인|추천의도|abstract|introduction|references|conclusion)$/i;

export function isContextText(text: string, title: string) {
  const line = text.trim().normalize("NFC");
  if (!line || line === title.trim().normalize("NFC") || pageNumber.test(line) || keywords.test(line)) return false;
  if (line.length > 160) return true;
  if (/^#{1,6}\s|^[-_*─•·\s]{3,}$/.test(line)) return false;
  if (line.includes("|") && /(?:학회지|저널|journal|\d+권\s*제?\d+호)/i.test(line)) return false;
  const heading = line.replace(/^(?:(?:제\s*)?\d+\s*[장절부]|(?:\d+(?:\.\d+)*|[IVXⅠ-Ⅹ]+)[.)])\s*/i, "");
  if (section.test(heading.replace(/\s/g, ""))) return false;
  if (/[.!?。！？…“”"「」]/.test(heading.replace(/^(?:표|그림|table|figure)\s*\d+\./i, ""))) return true;
  return !(/^(?:표|그림|table|figure)\s*\d+[.:\s]|^<\s*(?:표|그림)\s*\d+\s*>/i.test(line)
    || /^(?:범주\(문항 수\)|모형 B 표준오차|문항 요인1 )/.test(line)
    || /(?:에 미치는 (?:상대적 )?영향(?:력)?|에 관한 연구)$/.test(line)
    || (line.length < 55 && /^(?:제\s*\d+\s*[장절부]|[IVXⅠ-Ⅹ]+[.)]|\d+(?:\.\d+)*[.)])\s+/i.test(line)));
}

type Item = { id: string; text: string; ordinal: number };

export function buildContextIndex<T extends Item>(paragraphs: T[], title: string) {
  const before = new Map<string, T>();
  const after = new Map<string, T>();
  let last: T | undefined;
  for (const item of paragraphs) {
    if (last) before.set(item.id, last);
    if (!isContextText(item.text, title)) continue;
    if (last) after.set(last.id, item);
    last = item;
  }
  function adjacent(current: T, direction: "previous" | "next", originOrdinal: number) {
    const item = (direction === "previous" ? before : after).get(current.id);
    return item && item.ordinal < originOrdinal ? item : undefined;
  }
  return { before, adjacent };
}
