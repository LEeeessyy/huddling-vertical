"use client";
import type { ImportProps } from "@/lib/reading-transfer";
import { useState } from "react";
import ImportForm from "./import-form";
import UrlImportForm from "./url-import-form";
import PdfImportForm from "./pdf-import-form";
import DocxImportForm from "./docx-import-form";

export default function ImportSwitcher({ onRead }: ImportProps) {
  const [method, setMethod] = useState<"url" | "file">("file");
  const [format, setFormat] = useState<"txt" | "pdf" | "docx">("pdf");
  return <section className="geulit-import-switcher" aria-label="원문 가져오기">
    <div className="geulit-tabs" aria-label="가져오기 방식">
      <button type="button" aria-pressed={method === "url"} onClick={() => setMethod("url")}>URL로 가져오기</button>
      <button type="button" aria-pressed={method === "file"} onClick={() => setMethod("file")}>파일 가져오기</button>
    </div>
    <div hidden={method !== "url"}><UrlImportForm onRead={onRead} /></div>
    <div hidden={method !== "file"} className="geulit-file-area">
      <div className="geulit-formats" aria-label="파일 형식">
        {(["pdf","docx","txt"] as const).map(type => <button type="button" key={type} aria-pressed={format === type} onClick={() => setFormat(type)}>{type.toUpperCase()}</button>)}
      </div>
      <div hidden={format !== "pdf"}><PdfImportForm onRead={onRead} /></div>
      <div hidden={format !== "docx"}><DocxImportForm onRead={onRead} /></div>
      <div hidden={format !== "txt"}><ImportForm onRead={onRead} /></div>
    </div>
  </section>;
}
