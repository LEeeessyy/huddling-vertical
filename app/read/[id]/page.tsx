"use client";

import { Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import { buildContextIndex } from "@/lib/context-navigation";
import { consumeReading, type ImportedReading } from "@/lib/reading-transfer";

import { ReadingFocus, ContextBar, restoreScroll } from "./reading-focus";
import { useAnnotations } from "./annotations";
import AiChoice from "./ai-choice";
import "../../geulit-ui.css";
import { ConnectReading, usePositionTracking } from "./account-reading";

type Reading = ImportedReading;

// The reading anchor is relative to the unobscured viewport, not the browser's top edge.
function readingTop() {
  const header = document.querySelector(".geulit-reader-header")?.getBoundingClientRect().bottom ?? 0;
  const tabs = document.querySelector(".geulit-mobile-tabs");
  const tabBottom = tabs instanceof HTMLElement && tabs.getClientRects().length ? tabs.getBoundingClientRect().bottom : 0;
  return Math.max(0, header, tabBottom) + 12;
}
const compactPanels = () => window.matchMedia("(min-width: 768px) and (max-width: 1279px)").matches;

type State = { kind: "loading" } | { kind: "error"; message: string } | { kind: "ready"; data: Reading };

function Measurement({ data }: { data: Reading }) {
  const [consent, setConsent] = useState<"unselected" | "granted" | "declined" | "withdrawn">(data.analyticsGranted ? "granted" : "unselected");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  async function choose(action: "grant" | "decline" | "withdraw" | "test") {
    setBusy(true);
    setNotice("");
    try {
      const response = await fetch("/api/measurement", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sessionId: data.sessionId, tabToken: data.tabToken, version: "1", action }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      if (action === "grant" && result.granted) setConsent("granted");
      if (action === "decline") setConsent("declined");
      if (action === "withdraw") setConsent("withdrawn");
      if (action === "test") setNotice("테스트를 마쳤습니다.");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "처리 실패. 원문은 계속 읽을 수 있습니다.");
    } finally {
      setBusy(false);
    }
  }
  const button = "rounded border px-3 py-2 disabled:opacity-50";
  return <section className="geulit-tool-group" aria-label="선택적 측정 동의">
    <h2 className="font-semibold">선택적 행동 측정 (v1)</h2>
    <p>이 읽기 세션에서 가명 ID와 테스트 행동(앞선 맥락 확인, 문단 탐색, 복귀, 선택적 자기보고 및 세션 종료·만료 포함) 및 시각을 기록합니다. 원문, 이메일, 파일명, URL은 기록하지 않으며 로그는 90일 후 삭제됩니다. 동의하지 않아도 읽을 수 있고 언제든 철회할 수 있습니다.</p>
    <p role="status">상태: {{ unselected: "미선택 (측정 안 함)", granted: "동의", declined: "거절", withdrawn: "철회" }[consent]}</p>
    <div className="flex flex-wrap gap-2">
      {consent === "granted" ? <button disabled={busy} className={button} onClick={() => choose("withdraw")}>동의 철회</button> : <>
        <button disabled={busy} className={button} onClick={() => choose("grant")}>동의</button>
        <button disabled={busy} className={button} onClick={() => choose("decline")}>거절</button>
      </>}
      <button disabled={busy} className={button} onClick={() => choose("test")}>테스트 행동</button>
    </div>
    {busy && <p role="status" className="text-sm">측정 설정을 처리하는 중…</p>}
    {notice && <p role="status">{notice}</p>}
  </section>;
}

type Paragraph = Reading["paragraphs"][number];
type Origin = { paragraphId: string; version: number; offset: number };
type Recovery =
  | { kind: "loading"; origin: Origin }
  | { kind: "no_previous"; origin: Origin }
  | { kind: "error"; origin: Origin; message: string }
  | { kind: "previous"; origin: Origin; previous: Paragraph; attemptId: string; proof: string; recorded: boolean };

type FeedbackTarget = { originId: string; version: number; attemptId: string; proof: string };

function ReturnNotice({ data, target, cancelled }: { data: Reading; target: FeedbackTarget | null; cancelled: boolean }) {
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const [open, setOpen] = useState(false);
  const [visible, setVisible] = useState(true);
  const [notice, setNotice] = useState("");
  const [paused, setPaused] = useState(false);
  useEffect(() => {
    if (open || paused || !visible) return;
    const timer = window.setTimeout(() => setVisible(false), notice || !target ? 3000 : 8000);
    return () => window.clearTimeout(timer);
  }, [open, paused, visible, notice, target]);

  async function respond(choice: "ready" | "difficult") {
    if (!target || inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setNotice("");
    try {
      const response = await fetch("/api/recovery/feedback", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sessionId: data.sessionId, tabToken: data.tabToken,
          documentId: data.document.id, version: target.version, originId: target.originId,
          attemptId: target.attemptId, feedbackProof: target.proof, choice }),
      });
      if (!response.ok) throw new Error();
      setNotice(choice === "difficult" ? "맥락을 다시 확인해 보세요." : "이어서 읽어보세요.");
    } catch {
      setNotice("응답을 보내지 못했어요.");
    } finally {
      inFlight.current = false;
      setBusy(false);
      setPaused(false);
      setOpen(false);
    }
  }

  if (!visible) return null;
  return <div className="return-notice"
    onMouseEnter={() => setPaused(true)} onMouseLeave={() => setPaused(false)}
    onFocus={() => setPaused(true)} onBlur={() => setPaused(false)}
    onKeyDown={e => { if (e.key === "Escape") setVisible(false); }}>
    <span role="status">{notice || (cancelled ? "탐색 취소" : "복귀 완료")}</span>
    {target && !notice && <>
      <button aria-expanded={open} onClick={() => setOpen(!open)}>의견 남기기</button>
      {open && <section aria-label="회복 자기보고">
        <p>지금 이어서 읽을 준비가 되었나요? (선택)</p>
        <div className="flex flex-wrap gap-2">
          <button disabled={busy} onClick={() => void respond("ready")}>이어서 읽을 수 있어요</button>
          <button disabled={busy} onClick={() => void respond("difficult")}>아직 어려워요</button>
          <button disabled={busy} onClick={() => setVisible(false)}>건너뛰기</button>
        </div>
      </section>}
    </>}
  </div>;
}

function ContextReader({ data, onStart, onEnd, blocked, tools }: { data: Reading; blocked: boolean; tools: ReactNode; onStart: (origin: Origin) => Promise<void>; onEnd: () => void }) {
  const context = useMemo(() => buildContextIndex(data.paragraphs, data.document.title),
    [data.paragraphs, data.document.title]);
  const ink = useAnnotations(`geulit:ink:${data.document.id}:${data.document.version}`);
  const originTop = useRef(0);
  const [recovery, setRecovery] = useState<Recovery | null>(null);
  const pending = useRef(false);
  const [navigating, setNavigating] = useState(false);
  const [navigationNotice, setNavigationNotice] = useState("");
  const [returning, setReturning] = useState(false);
  const [hideContext, setHideContext] = useState(false);
  const [returnError, setReturnError] = useState("");
  const [feedback, setFeedback] = useState<FeedbackTarget | null>(null);
  const [returned, setReturned] = useState<{ originId: string; cancelled: boolean } | null>(null);
  const resultPending = useRef<"success" | "fail" | "cancel" | null>(null);
  const [hasPendingResult, setHasPendingResult] = useState(false);
  const [left, setLeft] = useState(false);
  const [right, setRight] = useState(false);
  const [mobile, setMobile] = useState<"document" | "reader" | "tools">("reader");
  const layoutAnchor = useRef<{ id: string; fraction: number; top: number } | null>(null);
  function rememberLayout() {
    const nodes = Array.from(document.querySelectorAll<HTMLParagraphElement>("article p[data-ordinal]"));
    const line = readingTop();
    const node = nodes.find(el => el.getBoundingClientRect().bottom > line) ?? nodes.at(-1);
    if (!node) return;
    const rect = node.getBoundingClientRect();
    layoutAnchor.current = { id: node.id, fraction: Math.max(0, Math.min(1, (line - rect.top) / Math.max(1, rect.height))), top: Math.max(line, rect.top) };
  }
  useLayoutEffect(() => {
    const anchor = layoutAnchor.current;
    layoutAnchor.current = null;
    if (!anchor) return;
    const node = document.getElementById(anchor.id);
    if (node) {
      const rect = node.getBoundingClientRect();
      window.scrollTo({ top: Math.max(0, window.scrollY + rect.top + rect.height * anchor.fraction - anchor.top), behavior: "instant" });
    }
  }, [left, right]);
  function togglePanel(panel: "left" | "right") {
    rememberLayout();
    if (panel === "left") {
      if (!left && compactPanels()) setRight(false);
      setLeft(v => !v);
    } else {
      if (!right && compactPanels()) setLeft(false);
      setRight(v => !v);
    }
  }
  useEffect(() => {
    const query = window.matchMedia("(min-width: 768px) and (max-width: 1279px)");
    const collapse = (event: MediaQueryListEvent) => {
      if (event.matches && left && right) setLeft(false);
    };
    query.addEventListener("change", collapse);
    return () => query.removeEventListener("change", collapse);
  }, [left, right]);

  async function start(paragraph: Paragraph, element: HTMLParagraphElement) {
    const previous = context.before.get(paragraph.id);
    if (!previous || blocked || pending.current || recovery?.kind === "previous") return;
    pending.current = true;
    setNavigationNotice("");
    setReturnError("");
    setReturned(null);
    setFeedback(null);
    resultPending.current = null;
    setHasPendingResult(false);
    const bounds = element.getBoundingClientRect();
    const offset = Math.max(0, Math.min(1, (readingTop() - bounds.top) / Math.max(bounds.height, 1)));
    const origin = { paragraphId: paragraph.id, version: data.document.version, offset };
    setRecovery({ kind: "loading", origin });
    originTop.current = bounds.top;
    try {
      await onStart(origin);
      const response = await fetch("/api/recovery", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sessionId: data.sessionId, tabToken: data.tabToken,
          documentId: data.document.id, version: origin.version, paragraphId: origin.paragraphId,
          offset: data.tabToken === null ? origin.offset : null }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      if (result.kind === "no_previous") { setRecovery({ kind: "no_previous", origin }); onEnd(); }
      else if (result.kind === "previous") setRecovery({
        kind: "previous", origin, previous, attemptId: result.attemptId, proof: result.proof, recorded: result.recorded,
      });
      else throw new Error("맥락 확인 결과를 처리하지 못했습니다.");
    } catch (error) {
      setRecovery({ kind: "error", origin, message: error instanceof Error ? error.message : "맥락 확인 실패" });
      onEnd();
    } finally {
      pending.current = false;
    }
  }

  async function navigate(direction: "previous" | "next") {
    if (pending.current || recovery?.kind !== "previous" || resultPending.current) return;
    const destination = direction === "previous" ? earlier : later;
    if (!destination) return;
    pending.current = true;
    setNavigating(true);
    setNavigationNotice("");
    try {
      const response = await fetch("/api/recovery/navigate", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sessionId: data.sessionId, tabToken: data.tabToken,
          documentId: data.document.id, version: recovery.origin.version,
          originId: recovery.origin.paragraphId, attemptId: recovery.attemptId, proof: recovery.proof,
          currentId: recovery.previous.id, direction }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      if (result.kind === "boundary") {
        setNavigationNotice("더 이동할 수 없습니다.");
      } else if (result.kind === "paragraph") {
        // One authorized action per click. Skip intervening labels locally in
        // the same document version without recording extra navigation events.
        setRecovery(current => current?.kind === "previous" && current.attemptId === recovery.attemptId
          ? { ...current, previous: destination } : current);

      } else throw new Error("탐색 결과를 처리하지 못했습니다.");
    } catch (error) {
      setNavigationNotice(error instanceof Error ? error.message : "문단 탐색 실패");
    } finally {
      pending.current = false;
      setNavigating(false);
    }
  }

  async function returnAction(active: Extract<Recovery, { kind: "previous" }>, action: "attempt" | "success" | "fail" | "cancel") {
    const response = await fetch("/api/recovery/return", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sessionId: data.sessionId, tabToken: data.tabToken,
        documentId: data.document.id, version: active.origin.version,
        originId: active.origin.paragraphId, attemptId: active.attemptId, proof: active.proof, action }),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error);
    const expected = { attempt: "returning", success: "returned", fail: "return_failed", cancel: "cancelled" }[action];
    if (result.status !== expected) throw new Error("복귀 상태를 확인할 수 없습니다.");
    return result as { status: string; recorded: boolean; originOffset: number | null; feedbackProof: string | null };
  }

  const nextFrame = () => new Promise<void>(resolve => requestAnimationFrame(() => resolve()));

  async function finish(action: "return" | "cancel") {
    if (pending.current || recovery?.kind !== "previous") return;
    pending.current = true;
    setReturning(true);
    setReturnError("");
    const active = recovery;
    try {
      // Retry result delivery without re-scrolling or starting a new attempt.
      let outcome = resultPending.current;
      if (!outcome && action === "cancel") outcome = "cancel";
      if (!outcome) {
        const validation = await returnAction(active, "attempt");
        const offset = data.tabToken === null ? validation.originOffset : active.origin.offset;
        setHideContext(true);
        setMobile("reader");
        await nextFrame();
        await nextFrame();
        const element = document.getElementById(`paragraph-${active.origin.paragraphId}`);
        let restored = false;
        if (element instanceof HTMLParagraphElement && typeof offset === "number" &&
            Number.isFinite(offset) && offset >= 0 && offset <= 1) {
          const rect = element.getBoundingClientRect();
          const anchor = window.scrollY + rect.top + rect.height * offset;
          const maxScroll = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
          const top = readingTop();
          const target = Math.max(0, Math.min(maxScroll, anchor - Math.max(top, originTop.current)));
          await restoreScroll(target);
          await nextFrame();
          await nextFrame();
          const after = element.getBoundingClientRect();
          const point = after.top + after.height * offset;
          // At the end of a document the target may be clamped to the page edge.
          restored = Math.abs(window.scrollY - target) <= 3 && point >= top - 3 && point <= window.innerHeight + 3;
          if (restored) element.focus({ preventScroll: true });
        }
        outcome = restored ? "success" : "fail";
      }
      resultPending.current = outcome;
      setHasPendingResult(true);
      const result = await returnAction(active, outcome);
      resultPending.current = null;
      setHasPendingResult(false);
      if (outcome === "fail") {
        setHideContext(false);
        setReturnError("읽던 위치를 복원하지 못했습니다. 다시 시도하거나 취소할 수 있습니다.");
      } else {
        setRecovery(null);
        setHideContext(false);
        setMobile("reader");
        onEnd();
        if (outcome === "success" && typeof result.feedbackProof === "string") {
          setFeedback({ originId: active.origin.paragraphId, version: active.origin.version,
            attemptId: active.attemptId, proof: result.feedbackProof });
        }
        setReturned({ originId: active.origin.paragraphId, cancelled: outcome === "cancel" });
      }
    } catch (error) {
      setHideContext(false);
      setReturnError(error instanceof Error ? error.message : "복귀 처리 실패");
    } finally {
      pending.current = false;
      setReturning(false);
    }
  }

  const focused = !hideContext && recovery?.kind === "previous" ? recovery : null;
  const originOrdinal = data.paragraphs.find(item => item.id === recovery?.origin.paragraphId)?.ordinal ?? 0;
  const earlier = focused && context.adjacent(focused.previous, "previous", originOrdinal);
  const later = focused && context.adjacent(focused.previous, "next", originOrdinal);
  return <>
    <div className="geulit-mobile-tabs" inert={!!recovery && !hideContext && mobile === "reader"} role="tablist" aria-label="읽기 메뉴">
      {([["document","문서"],["reader","읽기"],["tools","도구"]] as const).map(([key,label]) =>
        <button key={key} type="button" role="tab" aria-selected={mobile === key} onClick={() => setMobile(key)}>{label}</button>)}
    </div>
    <div className="geulit-reader-grid" data-left={left} data-right={right} data-mobile={mobile}>
      <aside className="geulit-side geulit-document-side" aria-label="문서">
        <div className={left ? "geulit-panel" : "geulit-rail"}>
          <div className="geulit-panel-head">{left && <h2>문서</h2>}<button className="geulit-icon" title={left ? "문서 접기" : "문서 펼치기"} aria-label={left ? "문서 접기" : "문서 펼치기"} aria-expanded={left} onClick={() => togglePanel("left")}>{left ? "‹" : "›"}</button></div>
          {!left && <button className="geulit-icon geulit-rail-action" aria-label="문서 정보" title="문서 정보" onClick={() => togglePanel("left")}>▤</button>}
          <div className="geulit-document-content"><h3>{data.document.title}</h3><p className="text-sm">{data.paragraphs.length}개 문단</p><p className="text-sm break-all">읽기 세션: {data.sessionId}</p>{data.accountOwned && <p className="text-sm">계정에 저장된 글 · <a href="/recent" className="underline">최근 글</a></p>}{tools}</div>
        </div>
      </aside>
      <div className="geulit-center" data-exploring={!!focused} data-restoring={hideContext}><h1>{data.document.title}</h1>
<article className="geulit-article">
    {data.paragraphs.map((p, index) => <div key={p.id} className="geulit-paragraph"
      data-has-context={context.before.has(p.id)}
      data-context={focused?.previous.id === p.id ? "focused" : focused?.origin.paragraphId === p.id ? "origin" : undefined}>
      {p.sourcePage && data.paragraphs[index - 1]?.sourcePage !== p.sourcePage && <p className="text-sm opacity-70">PDF {p.sourcePage}페이지</p>}
      {focused?.origin.paragraphId === p.id && <span className="context-origin">읽던 위치</span>}
      <p id={`paragraph-${p.id}`} data-ordinal={p.ordinal} tabIndex={0} onKeyDown={event => {
        if (event.target === event.currentTarget && event.key === "Enter" && index > 0 && !recovery) void start(p, event.currentTarget);
      }}>{ink.render(`paragraph-${p.id}`, p.text)}</p>
    </div>)}
    <ReadingFocus restoredId={returned && !returned.cancelled ? returned.originId : undefined} disabled={blocked || !!recovery} onStart={(index, element) => void start(data.paragraphs[index], element)} />
  </article>
  {ink.menu}
      </div>
      {ink.failed && <p className="ink-error" role="alert">형광펜 표시를 이 브라우저에 저장할 수 없습니다.</p>}
      <aside className="geulit-side geulit-tools-side" aria-label="도구">
        <div className={right ? "geulit-panel" : "geulit-rail"}>
          <div className="geulit-panel-head">{right && <h2>도구</h2>}<button className="geulit-icon" title={right ? "도구 접기" : "도구 펼치기"} aria-label={right ? "도구 접기" : "도구 펼치기"} aria-expanded={right} onClick={() => togglePanel("right")}>{right ? "›" : "‹"}</button></div>
          {!right && <button className="geulit-icon geulit-rail-action" aria-label="형광펜과 자유 메모" title="형광펜과 자유 메모" onClick={() => togglePanel("right")}>✎</button>}
          <div className="geulit-tools-content">
            {ink.panel}
          </div>
        </div>
      </aside>
      {returned && <ReturnNotice data={data} target={feedback} cancelled={returned.cancelled} />}
      {!hideContext && recovery && <ContextBar paragraphId={focused?.previous.id}>
        {recovery.kind === "loading" && <p role="status">앞선 문단을 불러오는 중…</p>}
        {recovery.kind === "no_previous" && <p role="status">이전 문단이 없습니다.</p>}
        {recovery.kind === "error" && <p role="alert">{recovery.message}</p>}
        {focused && <>
          <span className="context-distance" role="status" aria-atomic="true">
            읽던 곳에서 <strong>{originOrdinal - focused.previous.ordinal}문단 전</strong>
            <span className="sr-only"> · 현재 {focused.previous.ordinal}번째 문단, 읽던 위치 {originOrdinal}번째 문단</span>
          </span>
          {(navigationNotice || returnError) && <p className="context-notice" role="alert">{returnError || navigationNotice}</p>}
          <button disabled={returning || hasPendingResult || navigating || !earlier}
            onClick={() => void navigate("previous")}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 15l6-6 6 6"/></svg>이전 문단</button>
          <button disabled={returning || hasPendingResult || navigating || !later} onClick={() => void navigate("next")}>
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>다음 문단</button>
          <button data-return className="geulit-primary" disabled={navigating || returning}
            onClick={() => void finish("return")}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 5v7q0 3-3 3H4m5-5-5 5 5 5"/></svg>
            {returning ? "복귀 중…" : returnError ? "복귀 다시 시도" : "읽던 곳으로 복귀"}</button>
          <details className="context-options">
            <summary aria-label="맥락 탐색 옵션">•••</summary>
            <div>
              <button disabled={navigating || returning || hasPendingResult}
                onClick={() => void finish("cancel")}>탐색 취소</button>
              <AiChoice key={focused.attemptId} data={data} originId={focused.origin.paragraphId}
                attemptId={focused.attemptId} proof={focused.proof} />
            </div>
          </details>
        </>}
        {(recovery.kind === "error" || recovery.kind === "no_previous") &&
          <button data-return onClick={() => setRecovery(null)}>닫기</button>}
      </ContextBar>}
    </div>
  </>;

}

async function sessionAction(data: Reading, action: "touch" | "check" | "end", signal?: AbortSignal) {
  const response = await fetch("/api/reading/session", {
    method: "POST", headers: { "Content-Type": "application/json" }, cache: "no-store", signal,
    body: JSON.stringify({ sessionId: data.sessionId, tabToken: data.tabToken, documentId: data.document.id, action }),
  });
  const result = await response.json();
  if (response.status === 403) return { status: "unavailable", recorded: false };
  if (!response.ok) throw new Error(result.error);
  return result as { status: string; recorded: boolean };
}

function ActiveReading({ data, onConnected }: { data: Reading; onConnected: () => void }) {
  const tracking = usePositionTracking(data);
  const [exploring, setExploring] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const connectingRef = useRef(false);
  function connectionBusy(value:boolean) { connectingRef.current=value;setConnecting(value); }
  async function pausePosition(origin: Origin) {
    tracking.setPaused(true);
    setExploring(true);
    await tracking.save(origin, true);
  }
  function resumePosition() { tracking.setPaused(false); setExploring(false); }
  const [ending, setEnding] = useState(false);
  const [closed, setClosed] = useState(false);
  const [error, setError] = useState("");
  const stopping = useRef(false);

  useEffect(() => {
    let active = true;
    let lastTouch = 0;
    let inflight = false;
    const controller = new AbortController();
    async function check(action: "touch" | "check") {
      if (!active || stopping.current || connectingRef.current || inflight || document.visibilityState !== "visible") return;
      inflight = true;
      try {
        const result = await sessionAction(data, action, controller.signal);
        if (!active || stopping.current || connectingRef.current) return;
        if (result.status !== "active") {
          stopping.current = true;
          setClosed(true);
        }
      } catch {
        // An offline reader can continue; the next check or server expiry
        // handles the session without inventing an analytics event.
      } finally {
        inflight = false;
      }
    }
    function activity() {
      if (Date.now() - lastTouch < 30_000) return;
      lastTouch = Date.now();
      void check("touch");
    }
    function visibility() { if (document.visibilityState === "visible") void check("check"); }
    window.addEventListener("pointerdown", activity);
    window.addEventListener("keydown", activity);
    window.addEventListener("scroll", activity, { passive: true });
    document.addEventListener("visibilitychange", visibility);
    const interval = window.setInterval(() => void check("check"), 60_000);
    return () => {
      active = false;
      controller.abort();
      window.removeEventListener("pointerdown", activity);
      window.removeEventListener("keydown", activity);
      window.removeEventListener("scroll", activity);
      document.removeEventListener("visibilitychange", visibility);
      window.clearInterval(interval);
    };
  }, [data]);

  async function end() {
    if (ending || connectingRef.current) return;
    stopping.current = true;
    setEnding(true);
    setError("");
    try {
      await tracking.save();
      const result = await sessionAction(data, "end", AbortSignal.timeout(8000));
      if (!["ended", "expired", "unavailable"].includes(result.status)) throw new Error("종료 상태를 확인하지 못했습니다.");
      // Full replacement clears tab-held reading state and avoids restoring
      // the just-ended screen through client navigation history.
      window.location.replace("/");
    } catch (err) {
      setError(err instanceof Error ? err.message : "종료 처리 실패");
      setEnding(false);
      stopping.current = false;
    }
  }

  if (closed) return <section className="geulit-state">
    <p role="status">읽기 세션이 만료되었거나 종료되었습니다. 이전 글과 위치를 다시 불러오지 않습니다.</p>
    <button className="rounded border px-4 py-2" onClick={() => window.location.replace("/")}>홈으로 이동</button>
  </section>;

  return <>
    <div className="geulit-reader-header"><strong>글잇</strong>
      <button className="rounded border px-4 py-2 disabled:opacity-50" disabled={ending || connecting} onClick={() => void end()}>
        {ending ? "종료 처리 중…" : "읽기 종료"}
      </button>
      {error && <div role="alert" className="text-sm">
        <p>{error} 다시 시도하거나 홈으로 이동할 수 있습니다. 서버 정리는 만료 시 재시도됩니다.</p>
        <button className="rounded border px-3 py-1" onClick={() => window.location.replace("/")}>홈으로 이동 (종료 확인 없이)</button>
      </div>}
    </div>
    <ContextReader key={data.sessionId} data={data} onStart={pausePosition} onEnd={resumePosition} blocked={connecting || ending}
      tools={<>
        <ConnectReading data={data} blocked={exploring || ending} onConnected={onConnected} onBusy={connectionBusy} />
        {tracking.notice && <p role="status" className="text-sm">{tracking.notice}</p>}
        <Measurement key={data.sessionId} data={data} />
      </>} />
  </>;
}

function Reader({ id }: { id: string }) {
  const [state, setState] = useState<State>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    // Defer the request so React development Strict Mode's first cleanup
    // cancels the initial effect before any session is created.
    const timer = window.setTimeout(async () => {
      try {
        const imported = consumeReading(id);
        if (imported) { window.scrollTo(0, 0); setState({ kind: "ready", data: imported }); return; }
        const response = await fetch("/api/read/" + encodeURIComponent(id), {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: "{}",
          cache: "no-store",
          signal: controller.signal,
        });
        const result = await response.json();
        if (!active) return;
        if (!response.ok) throw new Error(result.error || "글을 불러오지 못했습니다.");
        // Reading data and raw token stay in this component's memory only.
        window.scrollTo(0, 0);
        setState({ kind: "ready", data: result as Reading });
      } catch (error) {
        if (active) setState({ kind: "error", message: error instanceof Error ? error.message : "읽기 실패" });
      }
    }, 0);
    return () => { active = false; window.clearTimeout(timer); controller.abort(); };
  }, [id, attempt]);

  return (
    <main className="geulit-reader">
      {state.kind === "loading" && <div className="geulit-state"><h1>글잇</h1><p role="status">원문을 불러오는 중…</p></div>}
      {state.kind === "error" && <div className="geulit-state">
        <h1>글잇</h1>
        <h2>글을 열 수 없어요</h2>
        <p role="alert">{state.message}</p>
        <div className="geulit-state-actions">
          <Link className="geulit-action geulit-action-primary" href="/">홈으로 이동</Link>
          <button onClick={() => {
            setState({ kind: "loading" });
            setAttempt(n => n + 1);
          }}>다시 시도</button>
        </div>
      </div>}
      {state.kind === "ready" && <ActiveReading key={state.data.sessionId} data={state.data} onConnected={() =>
        setState(previous => previous.kind === "ready" ? { kind:"ready", data:{...previous.data, tabToken:null,accountOwned:true,resumePosition:null} } : previous)} />}
    </main>
  );
}

function RouteReader() {
  const { id } = useParams<{ id: string }>();
  return <Reader key={id} id={id} />;
}

export default function ReadPage() {
  return <Suspense fallback={<main className="geulit-reader"><div className="geulit-state"><h1>글잇</h1><p role="status">원문을 불러오는 중…</p></div></main>}><RouteReader /></Suspense>;
}


