"use client";

import { useState, useRef, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { stageReading, type ImportedReading } from "@/lib/reading-transfer";
import { createPastedTextForm } from "@/lib/paste-import";

export default function UrlImportForm() {
  const router = useRouter();
  const [busy, setBusy] = useState<"url" | "paste" | null>(null);
  const pending = useRef(false);
  const [error, setError] = useState("");
  const [pasteError, setPasteError] = useState("");
  const [showPaste, setShowPaste] = useState(false);
  const [rights, setRights] = useState(false);
  const [measure, setMeasure] = useState(false);

  async function openReading(response: Response) {
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "원문을 가져오지 못했습니다.");
    const reading = result as ImportedReading;
    if (!reading.document?.id || !Array.isArray(reading.paragraphs)) {
      throw new Error("읽기 정보를 받지 못했습니다. 다시 시도해주세요.");
    }
    stageReading(reading);
    router.push("/read/" + encodeURIComponent(reading.document.id));
  }

  async function submitUrl(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending.current || !rights) return;
    const form = new FormData(event.currentTarget);
    pending.current = true;
    setBusy("url");
    setError("");
    try {
      await openReading(await fetch("/api/import/url", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: form.get("url"), rights, measure }),
        signal: AbortSignal.timeout(30000),
      }));
    } catch (err) {
      setError(err instanceof Error ? (err.message === "사설 주소는 가져올 수 없습니다." ? "주소를 확인할 수 없거나 접근이 제한된 주소입니다. 공개 글의 URL을 확인해 주세요." : err.message) : "가져오기에 실패했습니다.");
      setShowPaste(true);
      pending.current = false;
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
        measure,
      );
      pending.current = true;
      setBusy("paste");
      await openReading(await fetch("/api/import/txt", {
        method: "POST",
        body: form,
        signal: AbortSignal.timeout(20000),
      }));
    } catch (err) {
      setPasteError(err instanceof Error ? err.message : "본문을 가져오지 못했습니다.");
      pending.current = false;
      setBusy(null);
    }
  }

  return (
    <section className="app-card w-full space-y-4" aria-labelledby="url-import-heading">
      <h2 id="url-import-heading" className="text-2xl font-semibold">URL 원문 가져오기</h2>
      <form onSubmit={submitUrl} className="space-y-4">
        <label className="block">공개 아티클 URL
          <input name="url" type="url" maxLength={2048} required disabled={busy !== null}
            placeholder="https://example.com/article" className="block w-full rounded border px-3 py-2" />
        </label>
        <label className="block">
          <input name="rights" type="checkbox" required checked={rights} onChange={e => setRights(e.target.checked)}
            disabled={busy !== null} /> 읽고 사용할 권한이 있는 공개 글입니다.
        </label>
        <p className="text-sm">로그인·유료벽이 있는 글은 가져올 수 없습니다. 비로그인 원문은 세션 종료 또는 만료 시 정리합니다.</p>
        <label className="block">
          <input name="measure" type="checkbox" checked={measure} onChange={e => setMeasure(e.target.checked)}
            disabled={busy !== null} /> 선택적 행동 측정에 동의합니다. 원문·출처 URL은 분석 로그에 포함하지 않습니다.
        </label>
        <button type="submit" disabled={busy !== null} className="app-button app-button-primary disabled:opacity-50">
          {busy === "url" ? "URL 가져오는 중…" : "URL 가져오기"}
        </button>
      </form>
      {error && <p role="alert">{error}</p>}
      {showPaste && (
        <form onSubmit={submitPaste} aria-labelledby="paste-import-heading" className="space-y-3 border-t pt-4">
          <h3 id="paste-import-heading" className="text-lg font-semibold">본문 직접 붙여넣기</h3>
          <p className="text-sm">읽고 사용할 권한이 있는 원문을 복사해 아래에 붙여넣어 주세요. 위의 사용 권한과 측정 동의 설정이 적용됩니다.</p>
          <label className="block">글 제목 (선택)
            <input name="title" type="text" maxLength={150} disabled={busy !== null}
              placeholder="글 제목" className="mt-1 block w-full rounded border px-3 py-2" />
          </label>
          <label className="block">본문
            <textarea name="text" rows={8} required maxLength={2000000} disabled={busy !== null}
              placeholder="복사한 본문을 여기에 붙여넣으세요."
              className="mt-1 block w-full resize-y rounded border px-3 py-2" />
          </label>
          <p className="text-sm">최대 2MB · 줄바꿈을 기준으로 문단을 나눕니다.</p>
          <button type="submit" disabled={busy !== null} className="app-button app-button-primary disabled:opacity-50">
            {busy === "paste" ? "본문 가져오는 중…" : "읽기 시작"}
          </button>
          {pasteError && <p role="alert">{pasteError}</p>}
        </form>
      )}
    </section>
  );
}
