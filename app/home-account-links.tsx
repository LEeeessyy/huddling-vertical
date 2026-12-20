"use client";
import Link from "next/link";
import {useEffect,useState} from "react";
export default function HomeAccountLinks(){
  const [show,setShow]=useState(false);
  useEffect(()=>{
    const c=new AbortController();
    fetch("/api/reading/account",{cache:"no-store",signal:c.signal}).then(r=>r.json()).then(d=>setShow(d.enabled===true&&d.signedIn===true)).catch(()=>{});
    return ()=>c.abort();
  },[]);
  return show?<nav className="flex gap-4 text-sm"><Link href="/recent" className="underline">최근 읽은 글</Link><Link href="/account" className="underline">계정 관리</Link></nav>:null;
}
