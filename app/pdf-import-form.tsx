"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { stageReading, type ImportedReading } from "@/lib/reading-transfer";
import { MAX_PDF_BYTES } from "@/lib/pdf-limits";

export default function PdfImportForm() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setError("");
    const form = new FormData(event.currentTarget);
    const file = form.get("file");
    if (!(file instanceof File) || !file.size || file.size > MAX_PDF_BYTES || !/\.pdf$/i.test(file.name)) {
      setError(!(file instanceof File) || !file.name ? "PDF 파일을 선택해 주세요." : !file.size ? "빈 PDF 파일입니다. 읽을 내용이 있는 파일을 선택해 주세요." : file.size > MAX_PDF_BYTES ? "PDF 파일이 4MB를 초과합니다. 더 작은 파일을 선택해 주세요." : "PDF 형식의 파일을 선택해 주세요."); return;
    }
    setBusy(true);
    try {
      const response = await fetch("/api/import/pdf", { method: "POST", body: form, signal: AbortSignal.timeout(40_000) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      const reading = result as ImportedReading;
      stageReading(reading);
      router.push("/read/" + encodeURIComponent(reading.document.id));
    } catch (error) {
      setError(error instanceof Error ? (error.message === "4MB 이하의 올바른 PDF 파일을 선택해주세요." ? "PDF 파일의 형식을 확인할 수 없습니다. 정상적인 PDF 파일을 선택해 주세요." : error.message) : "PDF 가져오기에 실패했습니다.");
      setBusy(false);
    }
  }
  return <form onSubmit={submit} className="app-card w-full space-y-4">
    <h2 className="text-2xl font-semibold">PDF 원문 가져오기</h2>
    <label className="block">PDF 파일 (최대 4MB, 50페이지)
      <input name="file" type="file" accept=".pdf,application/pdf" required disabled={busy} className="block w-full" />
    </label>
    <p className="text-sm">단일 열의 텍스트 PDF를 지원합니다. 스캔본·암호화 파일·복잡한 레이아웃은 지원하지 않습니다. 원문에 문단 경계나 띄어쓰기 정보가 없는 경우 자동 복원이 정확하지 않을 수 있습니다.</p>
    <label className="block"><input type="checkbox" name="rights" value="yes" required disabled={busy} /> 읽고 사용할 권한이 있는 PDF입니다.</label>
    <p className="text-sm">파일은 텍스트 추출을 위해서만 임시 처리합니다. 비로그인 원문은 세션 종료 또는 만료 시 정리합니다.</p>
    <label className="block"><input type="checkbox" name="measure" value="yes" disabled={busy} /> 선택적 행동 측정에 동의합니다. 원문과 파일명은 분석 로그에 포함하지 않습니다.</label>
    <button type="submit" disabled={busy} className="app-button app-button-primary disabled:opacity-50">{busy ? "PDF 가져오는 중…" : "PDF 가져오기"}</button>
    {error && <p role="alert">{error}</p>}
  </form>;
}
