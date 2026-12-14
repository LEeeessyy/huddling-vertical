"use client";

import { Suspense, useEffect, useRef, useState } from "react";
import { useParams } from "next/navigation";

type Reading = {
  document: { id: string; title: string; version: number };
  paragraphs: { id: string; ordinal: number; text: string }[];
  sessionId: string;
  tabToken: string | null;
};

type State = { kind: "loading" } | { kind: "error"; message: string } | { kind: "ready"; data: Reading };

function Measurement({ data }: { data: Reading }) {
  const [consent, setConsent] = useState<"unselected" | "granted" | "declined" | "withdrawn">("unselected");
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
      if (action === "test") setNotice(result.recorded ? "테스트 이벤트가 저장되었습니다." : "테스트 이벤트가 저장되지 않았습니다.");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "처리 실패. 원문은 계속 읽을 수 있습니다.");
    } finally {
      setBusy(false);
    }
  }
  const button = "rounded border px-3 py-2 disabled:opacity-50";
  return <section className="mb-8 space-y-3 rounded border p-4 text-sm" aria-label="선택적 측정 동의">
    <h2 className="font-semibold">선택적 행동 측정 (v1)</h2>
    <p>이 읽기 세션에서 가명 ID와 테스트 행동(앞선 맥락 확인 시작 및 문단 탐색 포함) 및 시각을 기록합니다. 원문, 이메일, 파일명, URL은 기록하지 않으며 로그는 90일 후 삭제됩니다. 동의하지 않아도 읽을 수 있고 언제든 철회할 수 있습니다.</p>
    <p role="status">상태: {{ unselected: "미선택 (측정 안 함)", granted: "동의", declined: "거절", withdrawn: "철회" }[consent]}</p>
    <div className="flex flex-wrap gap-2">
      {consent === "granted" ? <button disabled={busy} className={button} onClick={() => choose("withdraw")}>동의 철회</button> : <>
        <button disabled={busy} className={button} onClick={() => choose("grant")}>동의</button>
        <button disabled={busy} className={button} onClick={() => choose("decline")}>거절</button>
      </>}
      <button disabled={busy} className={button} onClick={() => choose("test")}>테스트 행동</button>
    </div>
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

function ContextReader({ data }: { data: Reading }) {
  const [recovery, setRecovery] = useState<Recovery | null>(null);
  const pending = useRef(false);
  const [navigating, setNavigating] = useState(false);
  const [navigationNotice, setNavigationNotice] = useState("");
  async function start(paragraph: Paragraph, element: HTMLParagraphElement) {
    if (pending.current || recovery?.kind === "previous") return;
    pending.current = true;
    setNavigationNotice("");
    const bounds = element.getBoundingClientRect();
    const offset = Math.max(0, Math.min(1, -bounds.top / Math.max(bounds.height, 1)));
    const origin = { paragraphId: paragraph.id, version: data.document.version, offset };
    setRecovery({ kind: "loading", origin });
    try {
      const response = await fetch("/api/recovery", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sessionId: data.sessionId, tabToken: data.tabToken,
          documentId: data.document.id, version: origin.version, paragraphId: origin.paragraphId,
          offset: data.tabToken === null ? origin.offset : null }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      if (result.kind === "no_previous") setRecovery({ kind: "no_previous", origin });
      else if (result.kind === "previous") setRecovery({
        kind: "previous", origin, previous: result.previous, attemptId: result.attemptId, proof: result.proof, recorded: result.recorded,
      });
      else throw new Error("맥락 확인 결과를 처리하지 못했습니다.");
    } catch (error) {
      setRecovery({ kind: "error", origin, message: error instanceof Error ? error.message : "맥락 확인 실패" });
    } finally {
      pending.current = false;
    }
  }

  async function navigate(direction: "previous" | "next") {
    if (pending.current || recovery?.kind !== "previous") return;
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
        // Only the viewed paragraph changes. Never replace the original position.
        setRecovery(current => current?.kind === "previous" && current.attemptId === recovery.attemptId
          ? { ...current, previous: result.paragraph } : current);
        setNavigationNotice("탐색 이벤트: " + (result.recorded ? "저장됨" : "저장 안 됨"));
      } else throw new Error("탐색 결과를 처리하지 못했습니다.");
    } catch (error) {
      setNavigationNotice(error instanceof Error ? error.message : "문단 탐색 실패");
    } finally {
      pending.current = false;
      setNavigating(false);
    }
  }

  return <article className="space-y-6 text-lg leading-8">
    {data.paragraphs.map(p => <div key={p.id} className="space-y-2">
      <p id={`paragraph-${p.id}`} data-ordinal={p.ordinal}>{p.text}</p>
      <button className="rounded border px-3 py-1 text-sm disabled:opacity-50"
        aria-label={`${p.ordinal}번째 문단 앞선 맥락 확인`}
        disabled={recovery?.kind === "loading" || recovery?.kind === "previous"}
        onClick={() => {
          const element = document.getElementById(`paragraph-${p.id}`);
          if (element instanceof HTMLParagraphElement) void start(p, element);
        }}>앞선 맥락 확인</button>
      {recovery?.origin.paragraphId === p.id && <section className="space-y-3 rounded border p-4 text-base" aria-label="앞선 맥락">
        {recovery.kind === "loading" && <p role="status">앞선 문단을 불러오는 중…</p>}
        {recovery.kind === "no_previous" && <p role="status">첫 문단입니다. 이전 문단이 없습니다.</p>}
        {recovery.kind === "error" && <p role="alert">{recovery.message}</p>}
        {recovery.kind === "previous" && <>
          <h2 className="font-semibold">{recovery.previous.ordinal}번째 문단 원문</h2>
          <p>{recovery.previous.text}</p>
          <p className="text-sm">최초 복귀 위치: {p.ordinal}번째 문단</p>
          <div className="flex flex-wrap gap-2">
            <button className="rounded border px-3 py-2 text-sm disabled:opacity-50"
              disabled={navigating || !data.paragraphs.some(item => item.ordinal < recovery.previous.ordinal)}
              onClick={() => void navigate("previous")}>이전 문단</button>
            <button className="rounded border px-3 py-2 text-sm disabled:opacity-50"
              disabled={navigating || !data.paragraphs.some(item => item.ordinal > recovery.previous.ordinal && item.ordinal < p.ordinal)}
              onClick={() => void navigate("next")}>다음 문단</button>
          </div>
          {!data.paragraphs.some(item => item.ordinal < recovery.previous.ordinal) && <p className="text-sm">첫 문단입니다.</p>}
          {!data.paragraphs.some(item => item.ordinal > recovery.previous.ordinal && item.ordinal < p.ordinal) && <p className="text-sm">출발 직전 문단입니다.</p>}
          {navigating && <p role="status">문단을 불러오는 중…</p>}
          {navigationNotice && <p role="status">{navigationNotice}</p>}
          <p className="text-xs opacity-70" role="status">회복 시작 이벤트: {recovery.recorded ? "저장됨" : "저장 안 됨"}</p>
          {/* S4 closes the inline context; exact scroll restoration is S6. */}
          <button className="rounded border px-3 py-2 text-sm" disabled={navigating} onClick={() => setRecovery(null)}>읽던 곳으로 복귀</button>
        </>}
      </section>}
    </div>)}
  </article>;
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
    <main className="mx-auto w-full max-w-2xl px-6 py-10">
      {state.kind === "loading" && <p role="status">원문을 불러오는 중…</p>}
      {state.kind === "error" && <div role="alert">
        <p>{state.message}</p>
        <button className="mt-4 rounded border px-4 py-2" onClick={() => {
          setState({ kind: "loading" });
          setAttempt(n => n + 1);
        }}>다시 시도</button>
      </div>}
      {state.kind === "ready" && <>
        <h1 className="mb-3 text-3xl font-bold">{state.data.document.title}</h1>
        <p className="mb-8 break-all text-xs opacity-70">읽기 세션: {state.data.sessionId}</p>
        <Measurement key={state.data.sessionId} data={state.data} />
        <ContextReader key={state.data.sessionId} data={state.data} />
      </>}
    </main>
  );
}

function RouteReader() {
  const { id } = useParams<{ id: string }>();
  return <Reader key={id} id={id} />;
}

export default function ReadPage() {
  return <Suspense fallback={<main className="p-6"><p role="status">원문을 불러오는 중…</p></main>}><RouteReader /></Suspense>;
}
