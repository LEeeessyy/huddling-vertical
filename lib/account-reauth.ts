import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { authOrigin } from "./supabase-auth";

const pendingName = "huddling-delete-pending";
const verifiedName = "huddling-delete-verified";
const proofAge = 600;
type Purpose = "pending" | "verified";
function secret() {
  const value = process.env.ACCOUNT_REAUTH_SECRET;
  if (!value || value.length < 32) throw new Error("Reauthentication unavailable");
  return value;
}
function digest(token: string) { return createHash("sha256").update(token).digest("hex"); }
function sign(purpose: Purpose, userId: string, token?: string) {
  const data = Buffer.from(JSON.stringify({ purpose, userId, exp: Date.now() + proofAge * 1000,
    ...(token ? { session: digest(token) } : {}) })).toString("base64url");
  return data + "." + createHmac("sha256", secret()).update(data).digest("base64url");
}
function verify(value: string | undefined, purpose: Purpose, userId: string, token?: string) {
  if (!value || value.length > 1024) return false;
  try {
    const parts = value.split(".");
    if (parts.length !== 2) return false;
    const [data, signature] = parts;
    const actual = Buffer.from(signature, "base64url");
    const expected = createHmac("sha256", secret()).update(data).digest();
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return false;
    const proof = JSON.parse(Buffer.from(data, "base64url").toString("utf8"));
    return proof.purpose === purpose && proof.userId === userId && proof.exp > Date.now() &&
      (purpose === "pending" || (token && proof.session === digest(token)));
  } catch { return false; }
}
const options = () => ({ httpOnly:true, secure:authOrigin().startsWith("https:"), sameSite:"lax" as const,path:"/",maxAge:proofAge });
export async function beginReauth(userId: string) {
  const store = await cookies();
  store.delete(verifiedName);
  store.set(pendingName,sign("pending",userId),options());
}
export async function finishReauth(userId: string, token: string) {
  const store = await cookies();
  const valid = verify(store.get(pendingName)?.value,"pending",userId);
  store.delete(pendingName);
  if (!valid) return false;
  store.set(verifiedName,sign("verified",userId,token),options());
  return true;
}
export async function hasReauth(userId: string, token: string) {
  const store = await cookies();
  return verify(store.get(verifiedName)?.value,"verified",userId,token);
}
export async function clearReauth() {
  const store = await cookies();
  store.delete(pendingName);
  store.delete(verifiedName);
}
