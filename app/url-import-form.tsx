"use client";
import {useState,type FormEvent} from "react";
import {useRouter} from "next/navigation";
import {stageReading,type ImportedReading} from "@/lib/reading-transfer";

export default function UrlImportForm(){
  const router=useRouter();
  const [busy,setBusy]=useState(false),[error,setError]=useState("");
  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault(); if(busy)return; setBusy(true);setError("");
    const form=new FormData(event.currentTarget);
    try {
      const response=await fetch("/api/import/url",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({url:form.get("url"),rights:form.get("rights")==="yes",measure:form.get("measure")==="yes"}),signal:AbortSignal.timeout(30000)});
      const result=await response.json();
      if(!response.ok)throw new Error(result.error);
      const reading=result as ImportedReading; stageReading(reading); router.push("/read/"+encodeURIComponent(reading.document.id));
    }catch(error){setError(error instanceof Error?error.message:"가져오기에 실패했습니다.");setBusy(false);}
  }
  return <form onSubmit={submit} className="app-card w-full space-y-4">
    <h2 className="text-2xl font-semibold">URL 원문 가져오기</h2>
    <label className="block">공개 아티클 URL<input name="url" type="url" maxLength={2048} required disabled={busy} placeholder="https://example.com/article" className="block w-full rounded border px-3 py-2"/></label>
    <label className="block"><input name="rights" type="checkbox" value="yes" required disabled={busy}/> 읽고 사용할 권한이 있는 공개 글입니다.</label>
    <p className="text-sm">로그인·유료벽이 있는 글은 가져올 수 없습니다. 비로그인 원문은 세션 종료 또는 만료 시 정리합니다.</p>
    <label className="block"><input name="measure" type="checkbox" value="yes" disabled={busy}/> 선택적 행동 측정에 동의합니다. 원문·출처 URL은 분석 로그에 포함하지 않습니다.</label>
    <button type="submit" disabled={busy} className="app-button app-button-primary disabled:opacity-50">{busy?"URL 가져오는 중…":"URL 가져오기"}</button>
    {error&&<div role="alert" className="space-y-2"><p>{error}</p><p className="text-sm">공개 글의 본문을 파일로 저장할 수 있다면 아래 PDF·DOCX 또는 위 TXT 가져오기를 이용해주세요.</p></div>}
  </form>;
}

