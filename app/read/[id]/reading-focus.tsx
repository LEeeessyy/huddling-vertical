import { useLayoutEffect, useRef, type ReactNode } from "react";

export function ReadingFocus({
  disabled,
  onStart,
}: {
  disabled: boolean;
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
      const buttonTop = Math.max(rect.top, Math.min(line - 22, rect.bottom - 44));
      const y = buttonTop - article.getBoundingClientRect().top;
      if (index !== current) {
        paragraphs[current]?.classList.remove("is-current");
        p.classList.add("is-current");
        current = index;
        button.hidden = index === 0;
        button.dataset.index = String(index);
        button.setAttribute(
          "aria-label",
          p.dataset.ordinal + "번째 문단 앞선 맥락 확인",
        );
      }
      button.style.transform = "translateY(" + y + "px)";
      // Keep the three-line label inside the gutter even near the viewport edge.
      const buttonBottom = buttonTop + 44;
      button.toggleAttribute("data-label-above", innerHeight - buttonBottom < 72);
    }
    function schedule() {
      if (!frame)
        frame = requestAnimationFrame(() => {
          frame = 0;
          update();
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
      if (p && p !== paragraphs[current]) update(paragraphs.indexOf(p));
    }
    update();
    const observer = new ResizeObserver(schedule);
    observer.observe(article);
    window.addEventListener("scroll", schedule);
    window.addEventListener("resize", schedule);
    article.addEventListener("pointermove", point);
    article.addEventListener("pointerup", point);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      article.removeEventListener("pointermove", point);
      article.removeEventListener("pointerup", point);
      paragraphs[current]?.classList.remove("is-current");
    };
  }, []);
  return (
    <button
      ref={ref}
      type="button"
      disabled={disabled}
      className="geulit-context-trigger"
      aria-haspopup="dialog"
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

export function ContextPopup({
  children,
  dismiss,
}: {
  children: ReactNode;
  dismiss: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    const anchor = document.querySelector(".geulit-context-trigger")!;
    dialog.showModal();
    function align() {
      const rect = anchor.getBoundingClientRect();
      dialog.style.left =
        Math.max(
          12,
          Math.min(
            rect.left - dialog.offsetWidth - 10,
            innerWidth - dialog.offsetWidth - 12,
          ),
        ) + "px";
      dialog.style.top =
        Math.max(
          12,
          Math.min(rect.top, innerHeight - dialog.offsetHeight - 12),
        ) + "px";
    }
    align();
    const observer = new ResizeObserver(align);
    observer.observe(dialog);
    window.addEventListener("resize", align);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", align);
      dialog.close();
    };
  }, []);
  return (
    <dialog
      ref={ref}
      className="geulit-context"
      aria-label="앞선 맥락"
      onCancel={(e) => {
        e.preventDefault();
        dismiss();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) dismiss();
      }}
    >
      <div>{children}</div>
    </dialog>
  );
}
