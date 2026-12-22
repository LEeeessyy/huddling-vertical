import { useEffect, useState } from "react";

const colors = ["#ffe893", "#abebcd", "#b8dfff", "#dfc9ff"];
const names = ["노랑", "초록", "파랑", "보라"];
type Span = { start: number; end: number };
type Highlight = Span & { color: number };
type Marks = Record<string, Highlight[]>;
type Target = {
  scrollY: number;
  ranges: Record<string, Span>;
  x: number;
  y: number;
  color?: number;
};

function replace(list: Highlight[], range: Span, color: number) {
  const result: Highlight[] = [];
  for (const mark of list) {
    if (mark.end <= range.start || mark.start >= range.end) result.push(mark);
    else {
      if (mark.start < range.start) result.push({ ...mark, end: range.start });
      if (mark.end > range.end) result.push({ ...mark, start: range.end });
    }
  }
  if (color >= 0) result.push({ ...range, color });
  return result.sort((a, b) => a.start - b.start);
}

function palette(active: number, choose: (n: number) => void) {
  return (
    <div className="ink-colors" role="group" aria-label="형광펜 색상">
      {colors.map((color, i) => (
        <button
          key={color}
          aria-label={names[i]}
          title={names[i]}
          aria-pressed={active === i}
          style={{ backgroundColor: color }}
          onClick={() => choose(i)}
        >
          {active === i ? "✓" : ""}
        </button>
      ))}
    </div>
  );
}

export function useAnnotations(key: string) {
  const [state, setState] = useState<{
    marks: Marks;
    color: number;
  }>(() => {
    try {
      const value = JSON.parse(localStorage.getItem(key) || "null");
      if (value?.marks && colors[value.color]) return value;
    } catch {}
    return { marks: {}, color: 0 };
  });
  const [failed, setFailed] = useState(false);
  const [target, setTarget] = useState<Target | null>(null);
  function save(next: typeof state) {
    setState(next);
    try {
      localStorage.setItem(key, JSON.stringify(next));
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }
  useEffect(() => {
    function hide() {
      setTarget(null);
    }
    function selection() {
      const selected = window.getSelection();
      if (!selected || selected.isCollapsed || !selected.rangeCount)
        return setTarget((current) =>
          current?.color === undefined ? null : current,
        );
      const range = selected.getRangeAt(0);
      const parent = range.commonAncestorContainer;
      if (
        !(parent instanceof Element ? parent : parent.parentElement)?.closest(
          ".geulit-article",
        )
      )
        return hide();
      const ranges: Target["ranges"] = {};
      for (const p of document.querySelectorAll<HTMLParagraphElement>(
        "article p[data-ordinal]",
      )) {
        if (!range.intersectsNode(p)) continue;
        const portion = document.createRange();
        portion.selectNodeContents(p);
        if (p.contains(range.startContainer))
          portion.setEnd(range.startContainer, range.startOffset);
        const start = p.contains(range.startContainer)
          ? portion.toString().length
          : 0;
        if (p.contains(range.endContainer))
          portion.setEnd(range.endContainer, range.endOffset);
        else portion.selectNodeContents(p);
        const end = portion.toString().length;
        if (start < end) ranges[p.id] = { start, end };
      }
      if (!Object.keys(ranges).length) return hide();
      const rect = range.getBoundingClientRect();
      setTarget({
        scrollY: window.scrollY,
        ranges,
        x: rect.left + rect.width / 2,
        y: rect.top > 155 ? rect.top - 64 : rect.bottom + 6,
      });
    }
    function onScroll() {
      setTarget((current) =>
        current?.scrollY === window.scrollY ? current : null,
      );
    }
    function keydown(e: KeyboardEvent) {
      if (e.key === "Escape") hide();
    }
    function outside(e: PointerEvent) {
      if (!(e.target instanceof Element && e.target.closest(".ink-menu")))
        hide();
    }
    document.addEventListener("selectionchange", selection);
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", keydown);
    window.addEventListener("scroll", onScroll);
    window.addEventListener("resize", hide);
    return () => {
      document.removeEventListener("selectionchange", selection);
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", keydown);
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", hide);
    };
  }, []);
  function apply(color: number) {
    if (!target) return;
    const marks = { ...state.marks };
    for (const [id, span] of Object.entries(target.ranges)) {
      marks[id] = replace(marks[id] || [], span, color);
    }
    save({ ...state, marks, color: color < 0 ? state.color : color });
    window.getSelection()?.removeAllRanges();
    setTarget(null);
  }
  function render(id: string, text: string) {
    const list = state.marks[id];
    if (!list?.length) return text;
    let offset = 0;
    const parts = [];
    for (const mark of list) {
      parts.push(text.slice(offset, mark.start));
      parts.push(
        <mark
          role="button"
          tabIndex={0}
          aria-label={text.slice(mark.start, mark.end) + " 형광펜 편집"}
          key={mark.start}
          style={{ backgroundColor: colors[mark.color] }}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              e.currentTarget.click();
            }
          }}
          onClick={(e) => {
            if (!window.getSelection()?.isCollapsed) return;
            const rect = e.currentTarget.getBoundingClientRect();
            setTarget({
              scrollY: window.scrollY,
              ranges: { [id]: mark },
              color: mark.color,
              x: e.clientX || rect.left,
              y: (e.clientY || rect.top) - 60,
            });
          }}
        >
          {text.slice(mark.start, mark.end)}
        </mark>,
      );
      offset = mark.end;
    }
    return [...parts, text.slice(offset)];
  }
  const menu = target && (
    <div
      className="ink-menu"
      style={{
        left: Math.max(124, Math.min(innerWidth - 124, target.x)),
        top: Math.max(8, Math.min(innerHeight - 64, target.y)),
      }}
      onMouseDown={(e) => e.preventDefault()}
    >
      {palette(target.color ?? state.color, apply)}
      <button onClick={() => apply(-1)}>지우기</button>
    </div>
  );
  const panel = (
    <>
      <h3>형광펜</h3>
      {palette(state.color, (color) => save({ ...state, color }))}
      <p className="text-sm">
        본문에서 문장을 선택해 색을 입히세요. 표시한 곳을 누르면 색을 바꾸거나
        지울 수 있어요.
      </p>
      <Note storageKey={key + ":note"} />
      <p className="text-sm">
        형광펜과 메모는 이 브라우저에만 자동 저장됩니다.
      </p>
    </>
  );
  return { render, menu, panel, failed };
}

// Keep typing independent of the article and its highlight ranges.
function Note({ storageKey }: { storageKey: string }) {
  const [note, setNote] = useState(() => {
    try {
      return localStorage.getItem(storageKey) ?? "";
    } catch {
      return "";
    }
  });
  const [status, setStatus] = useState("");
  return (
    <>
      <label htmlFor="reading-note">자유 메모</label>
      <textarea
        id="reading-note"
        rows={9}
        value={note}
        onChange={(e) => {
          const value = e.target.value;
          setNote(value);
          try {
            if (value) localStorage.setItem(storageKey, value);
            else localStorage.removeItem(storageKey);
            setStatus("저장됨");
          } catch {
            setStatus("저장 실패 · 닫기 전에 메모를 복사해 주세요.");
          }
        }}
        placeholder="읽으며 떠오른 생각을 적어 보세요."
      />
      {status && (
        <p role="status" className="text-sm">
          {status}
        </p>
      )}
    </>
  );
}
