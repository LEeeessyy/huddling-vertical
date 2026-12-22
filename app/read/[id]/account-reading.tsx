"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { isExampleReading } from "@/lib/example-reading";
import type { ImportedReading, ReadingPosition } from "@/lib/reading-transfer";

export async function accountAction(body: Record<string, unknown>) {
  const response = await fetch("/api/reading/account", { method: "POST", headers: {"Content-Type":"application/json"},
    body: JSON.stringify(body), keepalive: body.action === "save" });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || "계정 정보를 처리하지 못했습니다.");
  return result;
}

export function currentReadingPosition(data: ImportedReading): ReadingPosition | null {
  const nodes = Array.from(document.querySelectorAll<HTMLParagraphElement>("article p[data-ordinal]"));
  const line = Math.min(80, window.innerHeight / 4);
  const node = nodes.find(el => el.getBoundingClientRect().bottom > line) ?? nodes.at(-1);
  if (!node) return null;
  const paragraphId = node.id.replace(/^paragraph-/, "");
  if (!data.paragraphs.some(p => p.id === paragraphId)) return null;
  const bounds = node.getBoundingClientRect();
  return { paragraphId, version: data.document.version, offset: Math.max(0, Math.min(1, (line - bounds.top) / Math.max(1, bounds.height))) };
}
export function usePositionTracking(data: ImportedReading) {
  const paused = useRef(false);
  const saved = useRef("");
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const [notice, setNotice] = useState("");
  const save = useCallback(async (position?: ReadingPosition | null, force = false) => {
    if (!data.accountOwned || (paused.current && !force)) return;
    const at = position ?? currentReadingPosition(data);
    if (!at) return;
    const key = at.paragraphId + ":" + at.offset.toFixed(3);
    if (saved.current === key) return;
    const task = queue.current.catch(() => {}).then(async () => {
      if (saved.current === key || (paused.current && !force)) return;
      try {
        await accountAction({ action:"save", sessionId:data.sessionId, documentId:data.document.id, ...at });
        saved.current = key;
        setNotice("");
      } catch { setNotice("읽기 위치를 저장하지 못했습니다. 다시 스크롤하거나 종료할 때 재시도합니다."); }
    });
    queue.current = task;
    await task;
  }, [data]);

  useEffect(() => {
    if (!data.accountOwned) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let restoreFrame = 0;
    const resume = data.resumePosition;
    if (resume && resume.version === data.document.version) {
      paused.current = true;
      restoreFrame = requestAnimationFrame(() => {
        const target = document.getElementById("paragraph-" + resume.paragraphId);
        if (target) {
          const bounds = target.getBoundingClientRect();
          const line = Math.min(80, window.innerHeight / 4);
          window.scrollTo({ top: Math.max(0, window.scrollY + bounds.top + bounds.height * resume.offset - line), behavior: "instant" });
          saved.current = resume.paragraphId + ":" + resume.offset.toFixed(3);
        } else setNotice("이전 위치를 복원하지 못했습니다.");
        paused.current = false;
      });
    }
    function schedule() { if (paused.current) return; clearTimeout(timer); timer = setTimeout(() => void save(), 600); }
    function hide() { if (document.visibilityState === "hidden" && !paused.current) void save(); }
    window.addEventListener("scroll", schedule, { passive: true });
    document.addEventListener("visibilitychange", hide);
    return () => { clearTimeout(timer); cancelAnimationFrame(restoreFrame); window.removeEventListener("scroll",schedule); document.removeEventListener("visibilitychange",hide); };
  },[data,save]);
  return { setPaused: (value:boolean) => { paused.current=value; }, save, notice };
}

export function ConnectReading({ data, blocked, onConnected, onBusy }: { data: ImportedReading; blocked: boolean; onConnected: () => void; onBusy: (busy:boolean)=>void }) {
  const [enabled, setEnabled] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  useEffect(() => { const ctrl = new AbortController();
    fetch("/api/reading/account", {signal:ctrl.signal,cache:"no-store"}).then(r=>r.json()).then(r=>setEnabled(r.enabled===true)).catch(()=>{});
    return ()=>ctrl.abort();
  },[]);
  async function connect() {
    const position = currentReadingPosition(data);
    if (!position || blocked || !data.tabToken) return;
    setBusy(true); onBusy(true); setNotice("");
    try {
      await accountAction({ action:"connect", sessionId:data.sessionId, documentId:data.document.id,
        tabToken:data.tabToken,...position });
      onConnected();
    } catch (err) { setNotice(err instanceof Error ? err.message : "계정 연결에 실패했습니다."); }
    finally { setBusy(false); onBusy(false); }
  }
  if (!enabled || data.accountOwned || !data.tabToken || isExampleReading(data.document.id)) return null;
  return <section className="space-y-2 rounded border p-3 text-sm">
    <p>지금 글을 계정에 연결하면 다음에 이어 읽을 수 있어요. 이 탭을 닫지 말고 새 탭에서 로그인해 주세요.</p>
    <a href="/login" target="_blank" rel="noopener noreferrer" className="underline">새 탭에서 로그인</a>
    <button className="ml-3 rounded border px-3 py-2" disabled={busy || blocked} onClick={() => void connect()}>현재 글 계정에 연결</button>
    {notice && <p role="alert">{notice}</p>}
  </section>;
}
