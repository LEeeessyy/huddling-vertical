"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { stageReading, type ImportedReading } from "@/lib/reading-transfer";
import { MAX_DOCX_BYTES } from "@/lib/docx-limits";

export default function DocxImportForm() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setError("");
    const form = new FormData(event.currentTarget);
    const file = form.get("file");
    if (!(file instanceof File) || !file.size || file.size > MAX_DOCX_BYTES || !/\.docx$/i.test(file.name)) {
      setError(!(file instanceof File) || !file.name ? "DOCX 파일을 선택해 주세요." : !file.size ? "빈 DOCX 파일입니다. 읽을 내용이 있는 파일을 선택해 주세요." : file.size > MAX_DOCX_BYTES ? "DOCX 파일이 4MB를 초과합니다. 더 작은 파일을 선택해 주세요." : "DOCX 형식의 파일을 선택해 주세요."); return;
    }
    setBusy(true);
    try {
      const response = await fetch("/api/import/docx", { method: "POST", body: form, signal: AbortSignal.timeout(40_000) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      const reading = result as ImportedReading;
      stageReading(reading);
      router.push("/read/" + encodeURIComponent(reading.document.id));
    } catch (error) {
      setError(error instanceof Error ? error.message : "DOCX 가져오기에 실패했습니다.");
      setBusy(false);
    }
  }
  return <form onSubmit={submit} className="app-card w-full space-y-4">
    <h2 className="text-2xl font-semibold">DOCX 원문 가져오기</h2>
    <label className="block">DOCX 파일 (최대 4MB)
      <input name="file" type="file" accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document" required disabled={busy} className="block w-full" />
    </label>
    <p className="text-sm">Word 문서의 제목과 본문을 문단 순서대로 가져옵니다. 이미지와 서식은 제외하며, 암호화된 문서와 매크로 문서는 지원하지 않습니다.</p>
    <label className="block"><input type="checkbox" name="rights" value="yes" required disabled={busy} /> 읽고 사용할 권한이 있는 DOCX입니다.</label>
    <p className="text-sm">파일은 텍스트 추출을 위해서만 임시 처리합니다. 비로그인 원문은 세션 종료 또는 만료 시 정리합니다.</p>
    <label className="block"><input type="checkbox" name="measure" value="yes" disabled={busy} /> 선택적 행동 측정에 동의합니다. 원문과 파일명은 분석 로그에 포함하지 않습니다.</label>
    <button type="submit" disabled={busy} className="app-button app-button-primary disabled:opacity-50">{busy ? "DOCX 가져오는 중…" : "DOCX 가져오기"}</button>
    {error && <p role="alert">{error}</p>}
  </form>;
}
