import { useLayoutEffect, useRef, type ReactNode } from "react";

export function ReadingFocus({
  disabled,
  restoredId,
  onStart,
}: {
  disabled: boolean;
  restoredId?: string;
  onStart: (index: number, element: HTMLParagraphElement) => void;
}) {
  const ref = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    const button = ref.current!;
    const article = button.closest("article")!;
    const paragraphs = Array.from(
      article.querySelectorAll<HTMLParagraphElement>("p[data-ordinal]"),
    );
    if (!paragraphs.length) return;
    let current = -1,
      frame = 0;
    function update(index?: number) {
      const line = Math.max(
        innerHeight * 0.37,
        (document.querySelector(".geulit-mobile-tabs")?.getBoundingClientRect()
          .bottom || 80) + 24,
      );
      // Binary search avoids measuring every paragraph on long documents.
      let low = 0,
        high = paragraphs.length - 1;
      if (index === undefined) {
        while (low < high) {
          const mid = (low + high) >> 1;
          if (paragraphs[mid].getBoundingClientRect().bottom + 16 < line)
            low = mid + 1;
          else high = mid;
        }
        index = low;
        if (
          scrollY > 0 &&
          scrollY + innerHeight >= document.documentElement.scrollHeight - 2
        )
          index = paragraphs.length - 1;
      }
      const p = paragraphs[index];
      const rect = p.getBoundingClientRect();
      const buttonTop = Math.max(
        rect.top,
        Math.min(line - 22, rect.bottom - 44),
      );
      const y = buttonTop - article.getBoundingClientRect().top;
      if (index !== current) {
        paragraphs[current]?.classList.remove("is-current");
        p.classList.add("is-current");
        current = index;
        button.hidden = p.parentElement?.dataset.hasContext !== "true";
        button.dataset.index = String(index);
        button.setAttribute(
          "aria-label",
          p.dataset.ordinal + "번째 문단 앞선 맥락 확인",
        );
      }
      button.style.transform = "translateY(" + y + "px)";
      // Keep the three-line label inside the gutter even near the viewport edge.
      const buttonBottom = buttonTop + 44;
      button.toggleAttribute(
        "data-label-above",
        innerHeight - buttonBottom < 72,
      );
    }
    function schedule() {
      if (!frame)
        frame = requestAnimationFrame(() => {
          frame = 0;
          update(pinned ? restored : undefined);
        });
    }
    function point(event: PointerEvent) {
      if (
        event.buttons ||
        (event.type === "pointermove" && event.pointerType !== "mouse")
      )
        return;
      const p =
        event.target instanceof Element &&
        event.target.closest<HTMLParagraphElement>("p[data-ordinal]");
      if (p && p !== paragraphs[current]) {
        pinned = false;
        update(paragraphs.indexOf(p));
      }
    }
    // Preserve the chosen paragraph until the reader scrolls or points elsewhere.
    const restored = paragraphs.findIndex(p => p.id === "paragraph-" + restoredId);
    const initialY = window.scrollY;
    let pinned = restored >= 0;
    function onScroll() {
      if (pinned && Math.abs(window.scrollY - initialY) < 1) return;
      pinned = false;
      schedule();
    }
    update(pinned ? restored : undefined);
    const observer = new ResizeObserver(schedule);
    observer.observe(article);
    window.addEventListener("scroll", onScroll);
    window.addEventListener("resize", schedule);
    article.addEventListener("pointermove", point);
    article.addEventListener("pointerup", point);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", schedule);
      article.removeEventListener("pointermove", point);
      article.removeEventListener("pointerup", point);
      paragraphs[current]?.classList.remove("is-current");
    };
  }, [restoredId]);
  return (
    <button
      ref={ref}
      type="button"
      disabled={disabled}
      className="geulit-context-trigger"
      onClick={(e) => {
        const i = Number(e.currentTarget.dataset.index);
        const p = e.currentTarget
          .closest("article")
          ?.querySelectorAll<HTMLParagraphElement>("p[data-ordinal]")[i];
        if (p && i > 0) onStart(i, p);
      }}
    >
      <svg
        width="22"
        height="22"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M3 11a9 9 0 1 1 2 7M3 5v6h6M12 7v5l3 2" />
      </svg>
      <span>앞선 맥락 확인</span>
    </button>
  );
}

// Only move the page when the selected paragraph is outside the reading area.
export function ContextBar({
  paragraphId,
  children,
}: {
  paragraphId?: string;
  children: ReactNode;
}) {
  const bar = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    if (!paragraphId) return;
    const element = document.getElementById("paragraph-" + paragraphId);
    if (!element) return;
    const header = document.querySelector(".geulit-reader-header");
    const tabs = document.querySelector(".geulit-mobile-tabs");
    const top =
      Math.max(
        header?.getBoundingClientRect().bottom ?? 0,
        tabs?.getBoundingClientRect().bottom ?? 0,
        bar.current?.getBoundingClientRect().bottom ?? 0,
      ) + 24;
    const bottom = innerHeight - 24;
    const rect = element.getBoundingClientRect();
    if (!bar.current?.contains(document.activeElement))
      element.focus({ preventScroll: true });
    if (rect.top < top || rect.bottom > bottom) {
      const gap = Math.max(0, (bottom - top - rect.height) / 2);
      window.scrollBy({
        top: rect.top - top - gap,
        behavior: matchMedia("(prefers-reduced-motion: reduce)").matches
          ? "instant"
          : "smooth",
      });
    }
  }, [paragraphId]);

  useLayoutEffect(() => {
    function escape(event: KeyboardEvent) {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      const menu = bar.current?.querySelector("details[open]");
      if (menu) menu.removeAttribute("open");
      else
        bar.current?.querySelector<HTMLButtonElement>("[data-return]")?.click();
    }
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, []);
  return (
    <nav
      ref={bar}
      id="context-navigation"
      className="context-bar"
      aria-label="앞선 맥락 탐색"
    >
      {children}
    </nav>
  );
}

export async function restoreScroll(target: number) {
  const from = window.scrollY;
  const distance = target - from;
  if (
    Math.abs(distance) < 3 ||
    matchMedia("(prefers-reduced-motion: reduce)").matches
  ) {
    window.scrollTo({ top: target, behavior: "instant" });
    return;
  }
  const start = performance.now();
  await new Promise<void>((resolve) => {
    function step(time: number) {
      const t = Math.max(0, Math.min(1, (time - start) / 250));
      window.scrollTo({
        top: from + distance * (1 - (1 - t) ** 3),
        behavior: "instant",
      });
      if (t < 1) requestAnimationFrame(step);
      else resolve();
    }
    requestAnimationFrame(step);
  });
}
