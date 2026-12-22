"use client";

import Link from "next/link";
import "./globals.css";
import "./geulit-ui.css";

export default function GlobalError({reset}: {error: Error & {digest?: string}; reset: () => void}) {
  return <html lang="ko"><body><main className="geulit-management">
    <header className="geulit-management-header"><strong>글잇</strong></header>
    <div className="geulit-management-content geulit-fallback-content max-w-lg">
      <h1>페이지를 불러오지 못했어요</h1>
      <p role="alert">잠시 후 다시 시도하거나 홈으로 이동해 주세요.</p>
      <div className="geulit-state-actions">
        <button className="geulit-action geulit-action-primary" onClick={reset}>다시 시도</button>
        <Link className="geulit-action" href="/">홈으로 이동</Link>
      </div>
    </div>
  </main></body></html>;
}
