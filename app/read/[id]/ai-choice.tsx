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
  return <section className="space-y-2 border-t pt-3 text-sm" aria-label="AI 관련 원문 추천">
    <h3 className="font-semibold">AI 관련 원문 추천</h3>
    <p>추천에 필요한 현재 문단과 앞선 문단만 처리하는 기능입니다. 제공자 및 보관 정책 미확정으로 현재 외부 전송과 동의는 비활성 상태입니다.</p>
    <div className="flex flex-wrap gap-2">
      <button className="rounded border px-3 py-2 opacity-50" disabled>AI 처리 동의 (준비 중)</button>
      <button className="rounded border px-3 py-2" disabled={busy} onClick={() => void choose("decline")}>동의하지 않기</button>
      <button className="rounded border px-3 py-2" disabled={busy} onClick={() => void choose("withdraw")}>동의 철회</button>
      <button className="rounded border px-3 py-2" disabled={busy} onClick={() => void choose("recommend")}>관련 원문 추천 확인</button>
    </div>
    {notice && <p role="status">{notice}</p>}
  </section>;
}
