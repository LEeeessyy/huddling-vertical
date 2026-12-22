"use client";

import { Suspense, useEffect, useState } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import type { ImportedReading as Reading } from "@/lib/reading-transfer";
import { ActiveReading } from "./active-reading";

type State = { kind: "loading" } | { kind: "error"; message: string } | { kind: "ready"; data: Reading };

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
