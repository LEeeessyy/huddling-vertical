"use client";
import Link from "next/link";
import {useEffect,useState} from "react";

export default function AccountPage() {
  const [status,setStatus] = useState<"loading"|"disabled"|"guest"|"ready"|"error">("loading");
  const [confirmed,setConfirmed] = useState("");
  const [notice,setNotice] = useState("");
  const [busy,setBusy] = useState(false);
  const [verified,setVerified] = useState(false);
  useEffect(()=>{
    const controller=new AbortController();
    fetch("/api/reading/account",{cache:"no-store",signal:controller.signal}).then(async r=>{
      if(!r.ok) throw new Error();
      const d=await r.json();
      setStatus(!d.enabled?"disabled":d.signedIn?"ready":"guest");
      setVerified(new URLSearchParams(window.location.search).get("reauth")==="1");
    }).catch(()=>{if(!controller.signal.aborted)setStatus("error");});
    return ()=>controller.abort();
  },[]);
  async function act(action:"reauth"|"delete") {
    setBusy(true);setNotice("");
    try {
      const response=await fetch("/api/account/delete",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action,confirmation:confirmed})});
      const d=await response.json();
      if(!response.ok) throw new Error(d.error);
      if(d.deleted) { window.location.replace("/"); return; }
      setVerified(false);
      setNotice("인증 메일을 보냈습니다. 이 브라우저에서 메일 링크를 열어 주세요.");
    } catch(err) {setNotice(err instanceof Error?err.message:"요청에 실패했습니다.");}
    finally{setBusy(false);}
  }
  return <main className="mx-auto w-full max-w-xl space-y-5 px-6 py-10">
    <Link href="/" className="underline">홈</Link><h1 className="text-2xl font-semibold">계정 관리</h1>
    {status==="loading"&&<p>확인 중...</p>}
    {status==="disabled"&&<p>계정 관리 기능을 준비 중입니다.</p>}
    {status==="guest"&&<Link href="/login" className="underline">로그인하기</Link>}
    {status==="error"&&<p role="alert">계정 상태를 확인하지 못했습니다.</p>}
    {status==="ready"&&<section className="app-card space-y-4">
      <h2 className="text-lg font-semibold">계정 삭제</h2>
      <p>계정과 저장한 글, 읽기 위치, 관련 기록을 삭제합니다. 삭제 후 복구할 수 없습니다.</p>
      <button className="app-button" disabled={busy} onClick={()=>void act("reauth")}>이메일로 본인 확인</button>
      {verified&&<><label className="block">확인을 위해 ‘계정 삭제’를 입력해 주세요.
        <input className="mt-2 block w-full rounded border p-2" value={confirmed} onChange={e=>setConfirmed(e.target.value)}/></label>
        <button className="rounded bg-red-700 px-4 py-3 text-white disabled:opacity-40" disabled={busy||confirmed!=="계정 삭제"} onClick={()=>void act("delete")}>계정 영구 삭제</button></>}
      {notice&&<p role="status">{notice}</p>}
    </section>}
  </main>;
}
