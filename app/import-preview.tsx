"use client";

import { useRef, useState } from "react";
import type { ImportedReading } from "@/lib/reading-transfer";
import type { ImportPreview } from "@/lib/import-preview";

export function useImportPreview() {
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const pending = useRef(false);
  const upload = useRef<FormData | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");

  function dismiss() {
    setPreview(null);
    setSaveError("");
    upload.current = null;
  }

  async function load(request: () => Promise<Response>, input?: FormData) {
    if (pending.current) return;
    pending.current = true;
    dismiss();
    try {
      const response = await request();
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      if ((result.status !== "partial" && result.status !== "unverifiable" && result.status !== "ready") ||
          !Array.isArray(result.paragraphs)) throw new Error("미리보기를 받지 못했습니다.");
      upload.current = input ?? null;
      setPreview(result);
    } finally {
      pending.current = false;
    }
  }

  async function save(onRead: (reading: ImportedReading) => void) {
    if (pending.current || !upload.current || !preview?.confirmation) return;
    pending.current = true;
    setSaving(true);
    setSaveError("");
    try {
      upload.current.set("confirmation", preview.confirmation);
      const response = await fetch("/api/import/txt", {
        method: "POST", body: upload.current, signal: AbortSignal.timeout(25000),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      onRead(result);
      dismiss();
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : "저장을 확인하지 못했습니다.");
    } finally {
      pending.current = false;
      setSaving(false);
    }
  }

  return { preview, load, pending, dismiss, save, saving, saveError };
}

export default function Preview({ preview, onDismiss, onSave, saving, saveError }: {
  preview: ImportPreview | null;
  onDismiss: () => void;
  onSave?: () => void;
  saving?: boolean;
  saveError?: string;
}) {
  if (!preview) return null;
  return <section aria-label="가져오기 미리보기" className="space-y-3 border-t pt-4">
    <h3 className="text-lg font-semibold">미리보기 · {preview.title}</h3>
    {preview.sourceUrl && <a className="underline break-all" href={preview.sourceUrl}
      target="_blank" rel="noopener noreferrer">원문 열기</a>}
    <div role="status">
      <p>{preview.status === "ready" ? "원문 확인 완료" : preview.status === "partial" ? "부분 추출" : "검증 불가"} · 저장되지 않았습니다.</p>
      {preview.textDifference && <p>원문 {preview.textDifference.line}번째 줄부터
        공백이나 줄 경계가 달라졌습니다.</p>}
      <p>{preview.notice}</p>
      <p>추출한 문단 {preview.paragraphs.length}개{preview.status !== "ready" && " · 누락된 요소 수는 확인할 수 없습니다."}</p>
    </div>
    <div tabIndex={0} aria-label="추출한 본문" className="max-h-80 overflow-auto space-y-3">
      {preview.paragraphs.map((paragraph, i) => <div key={i}>
        {paragraph.sourcePage !== undefined && <small>원문 {paragraph.sourcePage}쪽</small>}
        <p className="whitespace-pre-wrap break-words">{paragraph.text}</p>
      </div>)}
    </div>
    {preview.status === "ready" && onSave
      ? <button type="button" disabled={saving} className="app-button app-button-primary" onClick={onSave}>
          {saving ? "저장 확인 중…" : "저장하고 읽기"}
        </button>
      : <p>원문에서 빠진 부분을 확인하거나, 사용할 권한이 있는 다른 형식의 파일을 선택해 주세요.</p>}
    {saveError && <p role="alert">{saveError}</p>}
    <button type="button" className="app-button" disabled={saving} onClick={onDismiss}>미리보기 닫기</button>
  </section>;
}
