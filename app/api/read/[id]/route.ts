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
    const auth = request.headers.get("authorization");
    const result = await fetch(new URL("/rest/v1/rpc/open_reading_s2", url), {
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
    const data: unknown = await result.json();
    if (data === null) return reply({ error: "글을 찾을 수 없거나 접근 권한이 없습니다." }, 404);
    return reply(data);
  } catch {
    return reply({ error: "글을 불러오지 못했습니다. 다시 시도해주세요." }, 502);
  }
}
