"use client";
import Link from "next/link";
import "../geulit-ui.css";
import {useEffect,useState} from "react";

export default function AccountPage() {
  const [status,setStatus] = useState<"loading"|"disabled"|"guest"|"ready"|"error">("loading");
  const [confirmed,setConfirmed] = useState("");
  const [notice,setNotice] = useState("");
  const [noticeError,setNoticeError] = useState(false);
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
    setBusy(true);setNotice("");setNoticeError(false);
    try {
      const response=await fetch("/api/account/delete",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action,confirmation:confirmed})});
      const d=await response.json();
      if(!response.ok) throw new Error(d.error);
      if(d.deleted) { window.location.replace("/"); return; }
      setVerified(false);
      setNotice("인증 메일을 보냈습니다. 이 브라우저에서 메일 링크를 열어 주세요.");
    } catch(err) {setNoticeError(true);setNotice(err instanceof Error?err.message:"요청에 실패했습니다.");}
    finally{setBusy(false);}
  }
  return <main className="geulit-management">
    <header className="geulit-management-header"><strong>글잇</strong><Link href="/" className="geulit-action">홈</Link></header>
    <div className="geulit-management-content max-w-xl">
      <h1>계정 관리</h1>
      {status==="loading"&&<p role="status" className="geulit-management-status">계정 상태를 확인하는 중…</p>}
      {status==="disabled"&&<div className="geulit-management-state"><p role="status">계정 관리 기능을 준비 중입니다.</p><Link href="/" className="geulit-action">홈으로 이동</Link></div>}
      {status==="guest"&&<div className="geulit-management-state"><p>계정을 관리하려면 로그인해 주세요.</p><Link href="/login" className="geulit-action geulit-action-primary">로그인하기</Link></div>}
      {status==="error"&&<div className="geulit-management-state"><p role="alert">계정 상태를 확인하지 못했습니다.</p><Link href="/" className="geulit-action">홈으로 이동</Link></div>}
      {status==="ready"&&<section className="geulit-management-state">
        <h2>계정 삭제</h2>
        <p>계정과 저장한 글, 읽기 위치, 관련 기록을 삭제합니다. 삭제 후 복구할 수 없습니다.</p>
        <button className="geulit-action" disabled={busy} onClick={()=>void act("reauth")}>이메일로 본인 확인</button>
        {verified&&<><label className="geulit-management-field">확인을 위해 ‘계정 삭제’를 입력해 주세요.
          <input value={confirmed} onChange={e=>setConfirmed(e.target.value)}/></label>
          <button className="geulit-action geulit-action-primary" disabled={busy||confirmed!=="계정 삭제"} onClick={()=>void act("delete")}>계정 영구 삭제</button></>}
        {busy&&<p role="status" className="geulit-management-status">요청을 처리하는 중…</p>}
        {notice&&<p role={noticeError?"alert":"status"}>{notice}</p>}
      </section>}
    </div>
  </main>;
}
