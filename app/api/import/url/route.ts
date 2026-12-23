import { importReply as reply, previewImport } from "@/lib/import-preview";
import { importUrl } from "@/lib/url-import";

export async function POST(request: Request) {
  if (request.headers.get("sec-fetch-site") === "cross-site") return reply({error:"유효하지 않은 요청입니다."},403);
  if (!request.body) return reply({error:"URL을 입력해주세요."},400);
  try {
    const reader=request.body.getReader(); const parts: Uint8Array[]=[]; let length=0;
    while(true){const chunk=await reader.read(); if(chunk.done)break; length+=chunk.value.length; if(length>8192){await reader.cancel();return reply({error:"URL 입력이 너무 깁니다."},413);} parts.push(chunk.value);}
    const data=JSON.parse(Buffer.concat(parts).toString("utf8"));
    if(typeof data.url!=="string"||data.rights!==true)return reply({error:"사용할 권한이 있는 공개 URL을 입력해주세요."},400);
    let article;
    try { article=await importUrl(data.url); }
    catch(error){return reply({error:error instanceof Error && /[가-힣]/.test(error.message)?error.message:"공개 아티클에 연결하지 못했습니다."},400);}
    return previewImport("url", article);
  }catch{return reply({error:"URL 가져오기에 실패했습니다."},400);}
}

