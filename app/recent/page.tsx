"use client";
import { useEffect, useState } from "react";
import Link from "next/link";

type Item = { id: string; title: string; sourceType: string | null; updatedAt: string };
export default function RecentPage() {
  const [items, setItems] = useState<Item[] | null>(null);
  const [error, setError] = useState("");
  const [confirm, setConfirm] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch("/api/reading/account", {method:"POST",headers:{"Content-Type":"application/json"},
          body:JSON.stringify({action:"recent"}),signal:controller.signal});
        const result = await response.json();
        if (!response.ok) throw new Error(result.error);
        setItems(result);
      } catch(e) { if (!controller.signal.aborted) setError(e instanceof Error?e.message:"최근 글을 불러오지 못했습니다."); }
    }
    void load();return ()=>controller.abort();
  },[]);
  async function remove(id: string) {
    setBusy(true);setError("");
    try {
      const response = await fetch("/api/reading/account",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:"delete",documentId:id})});
      const result = await response.json();
      if (!response.ok || !result.deleted) throw new Error(result.error||"삭제하지 못했습니다.");
      setItems(previous=>previous?.filter(item=>item.id!==id)??null);setConfirm(null);
    } catch(e) {setError(e instanceof Error?e.message:"삭제하지 못했습니다.");} finally {setBusy(false);}
  }
  return <main className="mx-auto max-w-2xl w-full space-y-4 px-6 py-10">
    <div className="flex justify-between"><Link href="/" className="underline">홈</Link><Link href="/account" className="underline">계정 관리</Link></div>
    <h1 className="text-2xl font-semibold">최근 읽은 글</h1>
    {error&&<p role="alert">{error} <Link href="/login" className="underline">로그인</Link></p>}
    {!items&&!error&&<p role="status">불러오는 중…</p>}
    {items?.length===0&&<p>아직 저장된 글이 없어요.</p>}
    {items?.map(item=><article key={item.id} className="rounded border p-4 space-y-2">
      <h2 className="font-semibold">{item.title}</h2><p className="text-sm">{new Date(item.updatedAt).toLocaleDateString("ko-KR")}</p>
      <Link href={"/read/"+encodeURIComponent(item.id)} className="underline" prefetch={false}>이어 읽기</Link>
      <button className="ml-4 underline" disabled={busy} onClick={()=>setConfirm(item.id)}>삭제</button>
      {confirm===item.id&&<div className="space-y-2"><p>원문과 읽기 위치를 삭제할까요? 되돌릴 수 없습니다.</p>
        <button className="rounded border px-3 py-2" disabled={busy} onClick={()=>void remove(item.id)}>삭제 확인</button>
        <button className="ml-2 rounded border px-3 py-2" disabled={busy} onClick={()=>setConfirm(null)}>취소</button>
      </div>}
    </article>)}
  </main>;
}
