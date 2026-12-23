import { readingAuthorization, accountEnabled, readingRpc } from "@/lib/reading-account";
import type { Content } from "@/lib/content-blocks";
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function reply(body: unknown, status = 200) {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!uuid.test(id)) return reply({ error: "글을 찾을 수 없습니다." }, 404);

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) return reply({ error: "DB 연결 설정을 확인해주세요." }, 503);

  try {
    const payload = await request.json() as { tabToken?: unknown };
    const token = payload.tabToken;
    if (token !== undefined && (typeof token !== "string" || token.length !== 72)) {
      return reply({ error: "유효하지 않은 읽기 세션입니다." }, 400);
    }
    const auth = await readingAuthorization(request, typeof token === "string" ? token : null);
    const result = await fetch(new URL("/rest/v1/rpc/open_reading_ocf04", url), {
      method: "POST",
      cache: "no-store",
      headers: {
        apikey: key,
        ...(auth ? { Authorization: auth } : {}),
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ p_document_id: id, p_tab_token: token ?? null }),
    });
    if (!result.ok) return reply({ error: "글을 불러오지 못했습니다." }, 502);
    const data = await result.json() as { content?: Content; paragraphs?: Array<{ id: string }> } | null;
    if (data === null) return reply({ error: "글을 찾을 수 없거나 접근 권한이 없습니다." }, 404);
    if (data.content?.blocks.some(block => block.kind !== "paragraph" || block.links?.length)) {
      return reply({ error: "이 글의 그림, 표 또는 서식은 현재 읽기 화면에서 온전히 표시할 수 없습니다." }, 409);
    }
    if (accountEnabled() && auth) {
      const position = await readingRpc("read_position_s18", { p_document_id: id }, auth);
      return reply({ ...data, paragraphs: data.paragraphs?.map(p => ({...p,sourcePage:position?.sourcePages?.[p.id]})), accountOwned: position?.accountOwned === true,
        resumePosition: position?.position ?? null });
    }
    return reply(data);
  } catch {
    return reply({ error: "글을 불러오지 못했습니다. 다시 시도해주세요." }, 502);
  }
}

