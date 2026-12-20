import { readingAuthorization, accountEnabled } from "@/lib/reading-account";
import { importUrl } from "@/lib/url-import";

function reply(body: unknown, status = 200) {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}
export async function POST(request: Request) {
  if (request.headers.get("sec-fetch-site") === "cross-site") return reply({error:"유효하지 않은 요청입니다."},403);
  const url=process.env.NEXT_PUBLIC_SUPABASE_URL, key=process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) return reply({error:"DB 연결 설정을 확인해주세요."},503);
  if (!request.body) return reply({error:"URL을 입력해주세요."},400);
  try {
    const reader=request.body.getReader(); const parts: Uint8Array[]=[]; let length=0;
    while(true){const chunk=await reader.read(); if(chunk.done)break; length+=chunk.value.length; if(length>8192){await reader.cancel();return reply({error:"URL 입력이 너무 깁니다."},413);} parts.push(chunk.value);}
    const data=JSON.parse(Buffer.concat(parts).toString("utf8"));
    if(typeof data.url!=="string"||data.rights!==true)return reply({error:"사용할 권한이 있는 공개 URL을 입력해주세요."},400);
    let article;
    try { article=await importUrl(data.url); }
    catch(error){return reply({error:error instanceof Error && /[가-힣]/.test(error.message)?error.message:"공개 아티클에 연결하지 못했습니다."},400);}
    const auth=await readingAuthorization(request);
    const response=await fetch(new URL("/rest/v1/rpc/import_url_s11",url),{method:"POST",cache:"no-store",signal:AbortSignal.timeout(12000),headers:{apikey:key,...(auth?{Authorization:auth}:{}),"Content-Type":"application/json"},body:JSON.stringify({p_title:article.title,p_paragraphs:article.paragraphs,p_source_url:article.sourceUrl,p_measure:data.measure===true})});
    if(!response.ok)return reply({error:"원문 저장을 완료하지 못했습니다."},502);
    const reading=await response.json();
    if(!reading?.document?.id)return reply({error:"원문 저장을 완료하지 못했습니다."},502);
    return reply({ ...reading, accountOwned: accountEnabled() && Boolean(auth) && reading.tabToken === null });
  }catch{return reply({error:"URL 가져오기에 실패했습니다."},400);}
}

