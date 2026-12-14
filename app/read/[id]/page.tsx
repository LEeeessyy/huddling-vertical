"use client";

import { Suspense, useEffect, useState } from "react";
import { useParams } from "next/navigation";

type Reading = {
  document: { id: string; title: string; version: number };
  paragraphs: { id: string; ordinal: number; text: string }[];
  sessionId: string;
  tabToken: string | null;
};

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
        <article className="space-y-6 text-lg leading-8">
          {state.data.paragraphs.map(p => <p key={p.id} data-ordinal={p.ordinal}>{p.text}</p>)}
        </article>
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
