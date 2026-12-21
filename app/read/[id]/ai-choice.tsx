"use client";
import { useState } from "react";
import type { ImportedReading } from "@/lib/reading-transfer";

export default function AiChoice({ data, originId, attemptId, proof }: {
  data: ImportedReading; originId: string; attemptId: string; proof: string;
}) {
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  async function choose(action: "decline" | "withdraw" | "recommend") {
    setBusy(true);
    try {
      const response = await fetch("/api/reading/ai", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, sessionId: data.sessionId, tabToken: data.tabToken,
          documentId: data.document.id, version: data.document.version, originId, attemptId, proof }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      setNotice(action === "recommend" ? "AI 제공자와 처리 정책 확인 전에는 추천을 사용할 수 없어요."
        : "외부 AI 처리에 동의하지 않았어요. 직접 탐색은 계속 이용할 수 있어요.");
    } catch (err) { setNotice(err instanceof Error ? err.message : "AI 설정을 확인하지 못했습니다."); }
    finally { setBusy(false); }
  }
  return <section className="geulit-tool-group geulit-ai" aria-label="AI 관련 원문 추천">
    <h3 className="font-semibold">AI 관련 원문 추천</h3>
    <p className="text-sm">준비 중 · 제공자와 보관 정책이 확정되기 전에는 추천 및 외부 전송을 사용할 수 없어요. 직접 탐색은 계속 이용할 수 있습니다.</p>
    <details className="geulit-ai-settings">
      <summary>AI 처리 설정</summary>
      <div className="geulit-state-actions">
      <button className="rounded border px-3 py-2 opacity-50" disabled>AI 처리 동의 (준비 중)</button>
      <button className="rounded border px-3 py-2" disabled={busy} onClick={() => void choose("decline")}>동의하지 않기</button>
      <button className="rounded border px-3 py-2" disabled={busy} onClick={() => void choose("withdraw")}>동의 철회</button>
      <button className="rounded border px-3 py-2" disabled={busy} onClick={() => void choose("recommend")}>추천 상태 확인</button>
      </div>
      {busy && <p role="status" className="text-sm">AI 설정을 확인하는 중…</p>}
      {notice && <p role="status">{notice}</p>}
    </details>
  </section>;
}
