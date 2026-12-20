import { createAuthClient } from "./supabase-auth";

export function accountEnabled() {
  return process.env.READING_ACCOUNT_ENABLED === "true" &&
    Boolean(process.env.SUPABASE_SERVICE_ROLE_KEY) && (process.env.ACCOUNT_REAUTH_SECRET?.length ?? 0) >= 32;
}
export function sameOrigin(request: Request) {
  const site = request.headers.get("sec-fetch-site");
  const origin = request.headers.get("origin");
  return site !== "cross-site" && (!origin || origin === new URL(request.url).origin);
}
export function privateReply(data: unknown, status = 200) {
  return Response.json(data, { status, headers: { "Cache-Control": "private, no-store", Vary: "Cookie" } });
}
export const isUuid = (v: unknown): v is string =>
  typeof v === "string" && /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(v);

export async function verifiedAccount() {
  const supabase = await createAuthClient();
  const { data, error } = await supabase.auth.getUser();
  if (error && error.name !== "AuthSessionMissingError" && error.status !== 401 && error.status !== 403) throw error;
  if (!data.user) return null;
  const { data: session, error: sessionError } = await supabase.auth.getSession();
  if (sessionError || !session.session || session.session.user.id !== data.user.id) throw new Error("Session unavailable");
  return { supabase, user: data.user, accessToken: session.session.access_token };
}

// Existing active guest tabs keep using their tab capability after signing in;
// only the explicit connect endpoint may claim them for the signed-in account.
export async function readingAuthorization(request: Request, tabToken?: string | null) {
  if (typeof tabToken === "string") return null;
  if (!accountEnabled()) return request.headers.get("authorization");
  if (!sameOrigin(request)) throw new Error("Cross-origin request");
  const account = await verifiedAccount();
  return account ? "Bearer " + account.accessToken : null;
}

export async function readingRpc(name: string, params: Record<string, unknown>, authorization: string | null) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) throw new Error("DB unavailable");
  const response = await fetch(new URL("/rest/v1/rpc/" + name, url), {
    method: "POST", cache: "no-store", signal: AbortSignal.timeout(12000),
    headers: { apikey: key, ...(authorization ? { Authorization: authorization } : {}), "Content-Type": "application/json" },
    body: JSON.stringify(params),
  });
  if (!response.ok) throw new Error("DB request failed");
  return response.json();
}
