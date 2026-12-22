"use client";

import { useState } from "react";
import { usePathname } from "next/navigation";
import { ActiveReading } from "../read/[id]/active-reading";
import type { ImportedReading } from "@/lib/reading-transfer";
import { exampleId, exampleTitle } from "@/lib/example-reading";
import Link from "next/link";
import HomeAccountLinks from "../home-account-links";
import ImportSwitcher from "../import-switcher";
import "../geulit-ui.css";

function readingPath(reading: ImportedReading) {
  return "/read/" + encodeURIComponent(reading.document.id);
}

export default function Home() {
  const [reading, setReading] = useState<ImportedReading | null>(null);
  const pathname = usePathname();

  function openImport(result: ImportedReading) {
    if (!result.document?.id || !result.sessionId || !result.paragraphs?.length) {
      throw new Error("읽기 정보를 받지 못했습니다. 다시 시도해 주세요.");
    }
    // The import already opened a session. Navigate within this document so
    // even a deployment change cannot discard the in-memory guest token.
    window.history.pushState(null, "", readingPath(result));
    setReading(result);
    window.scrollTo({ top: 0, behavior: "instant" });
  }

  if (reading && pathname === readingPath(reading)) {
    return <main className="geulit-reader">
      <ActiveReading key={reading.sessionId} data={reading} onConnected={() =>
        setReading({ ...reading, tabToken: null, accountOwned: true, resumePosition: null })} />
    </main>;
  }

  return (
    <main className="geulit-home">
      <div className="geulit-brand-bar">
        <strong>글잇</strong>
        <Link href="/login" className="text-sm underline">로그인</Link>
      </div>
      <HomeAccountLinks />
      <h1 className="text-2xl font-semibold">읽을 글 가져오기</h1>
      <p className="mb-4">읽고 싶은 글을 가져와 나만의 속도로 읽어 보세요.</p>
      <ImportSwitcher onRead={openImport} />
      <section className="geulit-example">
        <h2 className="text-2xl font-semibold">테스트 글 읽기</h2>
        <p className="font-semibold">{exampleTitle}</p>
        <p className="text-sm">유승엽 · 김진희 (2014) · 논문 28쪽 · 표는 텍스트로 제공됩니다.</p>
        <Link prefetch={false} className="app-button" href={`/read/${exampleId}`}>읽기 시작하기</Link>
      </section>
    </main>
  );
}


