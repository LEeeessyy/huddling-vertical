"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { stageReading, type ImportedReading } from "@/lib/reading-transfer";
import { MAX_TXT_BYTES } from "@/lib/txt-import";

export default function ImportForm() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setError("");
    const form = new FormData(event.currentTarget);
    const file = form.get("file");
    if (!(file instanceof File) || !file.size || file.size > MAX_TXT_BYTES) {
      setError(!(file instanceof File) || !file.name ? "TXT 파일을 선택해 주세요." : !file.size ? "빈 TXT 파일입니다. 읽을 내용이 있는 파일을 선택해 주세요." : "TXT 파일이 2MB를 초과합니다. 더 작은 파일을 선택해 주세요."); return;
    }
    setBusy(true);
    try {
      const response = await fetch("/api/import/txt", { method: "POST", body: form, signal: AbortSignal.timeout(20000) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      const reading = result as ImportedReading;
      stageReading(reading);
      router.push("/read/" + encodeURIComponent(reading.document.id));
    } catch (error) {
      setError(error instanceof Error ? error.message : "가져오기에 실패했습니다.");
      setBusy(false);
    }
  }
  return <form onSubmit={submit} className="app-card import-card w-full space-y-4">
    <h2 className="text-2xl font-semibold">TXT 원문 가져오기</h2>
    <label className="block">텍스트 파일 (최대 2MB)
      <input name="file" type="file" accept=".txt,text/plain" required disabled={busy} className="block w-full" />
    </label>
    <label className="block"><input type="checkbox" name="rights" value="yes" required disabled={busy} /> 읽고 사용할 권한이 있는 문서입니다.</label>
    <p className="text-sm">비로그인 원문은 활성 읽기 세션에서만 사용하며 종료하거나 만료되면 정리합니다. 새로고침 후 복원하지 않습니다.</p>
    <label className="block"><input type="checkbox" name="measure" value="yes" disabled={busy} /> 선택적 행동 측정에 동의합니다. 가져오기 성공 여부 등 가명 행동 로그만 저장하며 90일 후 삭제합니다. 원문과 파일명은 로그에 포함하지 않습니다. 읽는 중 철회 가능합니다.</label>
    <button type="submit" disabled={busy} className="app-button app-button-primary disabled:opacity-50">{busy ? "가져오는 중…" : "TXT 가져오기"}</button>
    {error && <p role="alert">{error}</p>}
  </form>;
}
