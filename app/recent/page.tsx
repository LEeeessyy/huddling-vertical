"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import "../geulit-ui.css";

type Item = { id: string; title: string; sourceType: string | null; updatedAt: string };
export default function RecentPage() {
  const [items, setItems] = useState<Item[] | null>(null);
  const [error, setError] = useState("");
  const [loadKind, setLoadKind] = useState<"disabled" | "guest" | "error" | null>(null);
  const [notice, setNotice] = useState("");
  const [confirm, setConfirm] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch("/api/reading/account", {method:"POST",headers:{"Content-Type":"application/json"},
          body:JSON.stringify({action:"recent"}),signal:controller.signal});
        const result = await response.json();
        if (!response.ok) {
          if (!controller.signal.aborted) setLoadKind(response.status === 401 ? "guest" : result.error === "계정 저장 기능은 준비 중입니다." ? "disabled" : "error");
          throw new Error(result.error);
        }
        setItems(result);
      } catch(e) { if (!controller.signal.aborted) setError(e instanceof Error?e.message:"최근 글을 불러오지 못했습니다."); }
    }
    void load();return ()=>controller.abort();
  },[]);
  async function remove(id: string) {
    setBusy(true);setError("");setNotice("");
    try {
      const response = await fetch("/api/reading/account",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:"delete",documentId:id})});
      const result = await response.json();
      if (!response.ok || !result.deleted) throw new Error(result.error||"삭제하지 못했습니다.");
      setItems(previous=>previous?.filter(item=>item.id!==id)??null);setConfirm(null);setNotice("글을 삭제했어요.");
    } catch(e) {setError(e instanceof Error?e.message:"삭제하지 못했습니다.");} finally {setBusy(false);}
  }
  return <main className="geulit-management">
    <header className="geulit-management-header"><strong>글잇</strong><Link href="/" className="geulit-action">홈</Link></header>
    <div className="geulit-management-content max-w-2xl">
      <div className="geulit-management-title"><h1>최근 읽은 글</h1><Link href="/account" className="geulit-action">계정 관리</Link></div>
      {error&&<div className="geulit-management-state" role="alert">
        <p>{error}</p>
        {!items && loadKind==="guest" && <Link href="/login" className="geulit-action geulit-action-primary">로그인</Link>}
        {!items && loadKind!=="guest" && <Link href="/" className="geulit-action">홈으로 이동</Link>}
      </div>}
      {!items&&!error&&<p role="status" className="geulit-management-status">불러오는 중…</p>}
      {notice&&<p role="status" className="geulit-management-status">{notice}</p>}
      {items?.length===0&&<div className="geulit-management-state">
        <h2>아직 저장된 글이 없어요.</h2>
        <Link href="/" className="geulit-action geulit-action-primary">글 가져오기</Link>
      </div>}
      {items?.map(item=><article key={item.id} className="geulit-management-row">
        <h2>{item.title}</h2>
        <p className="geulit-management-status">{new Date(item.updatedAt).toLocaleDateString("ko-KR")}</p>
        <div className="geulit-state-actions">
          <Link href={"/read/"+encodeURIComponent(item.id)} className="geulit-action geulit-action-primary" prefetch={false}>이어 읽기</Link>
          <button className="geulit-action" disabled={busy} onClick={()=>setConfirm(item.id)}>삭제</button>
        </div>
        {confirm===item.id&&<div className="geulit-management-state">
          <p>원문과 읽기 위치를 삭제할까요? 되돌릴 수 없습니다.</p>
          <div className="geulit-state-actions">
            <button className="geulit-action geulit-action-primary" disabled={busy} onClick={()=>void remove(item.id)}>{busy?"삭제 중…":"삭제 확인"}</button>
            <button className="geulit-action" disabled={busy} onClick={()=>setConfirm(null)}>취소</button>
          </div>
          {busy&&<p role="status" className="geulit-management-status">삭제 요청을 처리하는 중…</p>}
        </div>}
      </article>)}
    </div>
  </main>;
}
