"use client";

import { useState, type FormEvent } from "react";
import type { ImportProps } from "@/lib/reading-transfer";
import Preview, { useImportPreview } from "./import-preview";
import { createPastedTextForm } from "@/lib/paste-import";

export default function UrlImportForm({ onRead }: ImportProps) {
  const { preview, load, pending, dismiss, save, saving, saveError } = useImportPreview();
  const [busy, setBusy] = useState<"url" | "paste" | null>(null);
  const [error, setError] = useState("");
  const [pasteError, setPasteError] = useState("");
  const [showPaste, setShowPaste] = useState(false);
  const [rights, setRights] = useState(false);
  async function submitUrl(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending.current || !rights) return;
    const form = new FormData(event.currentTarget);
    setBusy("url");
    setError("");
    try {
      await load(() => fetch("/api/import/url", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: form.get("url"), rights }),
        signal: AbortSignal.timeout(30000),
      }));
    } catch (err) {
      setError(err instanceof Error ? (err.message === "사설 주소는 가져올 수 없습니다." ? "주소를 확인할 수 없거나 접근이 제한된 주소입니다. 공개 글의 URL을 확인해 주세요." : err.message) : "가져오기에 실패했습니다.");
      setShowPaste(true);
    } finally {
      setBusy(null);
    }
  }

  async function submitPaste(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending.current) return;
    setPasteError("");
    const fields = new FormData(event.currentTarget);
    try {
      const form = createPastedTextForm(
        String(fields.get("title") ?? ""),
        String(fields.get("text") ?? ""),
        rights,
        fields.get("measure") === "yes",
      );
      setBusy("paste");
      await load(() => fetch("/api/import/txt", {
        method: "POST",
        body: form,
        signal: AbortSignal.timeout(20000),
      }), form);
    } catch (err) {
      setPasteError(err instanceof Error ? err.message : "본문을 가져오지 못했습니다.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="app-card w-full space-y-4" aria-labelledby="url-import-heading">
      <h2 id="url-import-heading" className="text-2xl font-semibold">URL 원문 가져오기</h2>
      <form onSubmit={submitUrl} onChange={dismiss} className="space-y-4">
        <label className="block">공개 아티클 URL
          <input name="url" type="url" maxLength={2048} required disabled={busy !== null || saving}
            placeholder="https://example.com/article" className="block w-full rounded border px-3 py-2" />
        </label>
        <label className="block">
          <input name="rights" type="checkbox" required checked={rights} onChange={e => setRights(e.target.checked)}
            disabled={busy !== null || saving} /> 읽고 사용할 권한이 있는 공개 글입니다.
        </label>
        <p className="text-sm">로그인·유료벽이 있는 글은 가져올 수 없습니다.</p>
        <button type="submit" disabled={busy !== null || saving} className="app-button app-button-primary disabled:opacity-50">
          {busy === "url" ? "URL 가져오는 중…" : "URL 가져오기"}
        </button>
      </form>
      {error && <p role="alert">{error}</p>}
      {!showPaste && <button type="button" className="app-button" disabled={busy !== null || saving}
        onClick={() => setShowPaste(true)}>본문 직접 붙여넣기</button>}
      {showPaste && (
        <form onSubmit={submitPaste} onChange={dismiss} aria-labelledby="paste-import-heading" className="space-y-3 border-t pt-4">
          <h3 id="paste-import-heading" className="text-lg font-semibold">본문 직접 붙여넣기</h3>
          <p className="text-sm">읽고 사용할 권한이 있는 원문을 복사해 아래에 붙여넣어 주세요. 위의 사용 권한 확인이 적용됩니다.</p>
          <label className="block">글 제목 (선택)
            <input name="title" type="text" maxLength={150} disabled={busy !== null || saving}
              placeholder="글 제목" className="mt-1 block w-full rounded border px-3 py-2" />
          </label>
          <label className="block">본문
            <textarea name="text" rows={8} required maxLength={2000000} disabled={busy !== null || saving}
              placeholder="복사한 본문을 여기에 붙여넣으세요."
              className="mt-1 block w-full resize-y rounded border px-3 py-2" />
          </label>
          <p className="text-sm">최대 2MB · 줄바꿈을 기준으로 문단을 나눕니다.</p>
          <label className="block"><input type="checkbox" name="measure" value="yes" disabled={busy !== null || saving} /> 선택적 사용 기록에 동의합니다.</label>
          <button type="submit" disabled={busy !== null || saving} className="app-button app-button-primary disabled:opacity-50">
            {busy === "paste" ? "본문 가져오는 중…" : "본문 미리보기"}
          </button>
          {pasteError && <p role="alert">{pasteError}</p>}
        </form>
      )}
      <Preview preview={preview} onDismiss={dismiss} onSave={() => save(onRead)} saving={saving} saveError={saveError} />
    </section>
  );
}
