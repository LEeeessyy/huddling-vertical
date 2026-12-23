import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import type { Content } from "./content-blocks";
import { accountEnabled, isUuid, verifiedAccount } from "./reading-account";

const lifetime = 600;
type Input = { title: string; original: string; paragraphs: string[]; measure: boolean };
type Account = string | null;

export function canPreserveText(original: string, paragraphs: string[]) {
  // The current reader collapses tabs and runs of ordinary spaces.
  return original === paragraphs.join("\n") && !/\t| {2,}/.test(original);
}

function signature(secret: string, owner: Account, input: Input, id: string, expires: number) {
  return createHmac("sha256", secret).update("geulit:text-import:v1\0")
    .update(JSON.stringify([id, expires, owner, input.title, input.original, input.paragraphs, input.measure]))
    .digest();
}

export async function textImportAccount(): Promise<Account> {
  return accountEnabled() ? (await verifiedAccount())?.user.id ?? null : null;
}

export function textImportSettings() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  return url && key ? { url, key } : null;
}

export function issueConfirmation(secret: string, owner: Account, input: Input) {
  const id = randomUUID();
  const expires = Math.floor(Date.now() / 1000) + lifetime;
  return [id, expires, signature(secret, owner, input, id, expires).toString("hex")].join(".");
}

export function readConfirmation(secret: string, owner: Account, input: Input, ticket: string) {
  const parts = ticket.split(".");
  if (parts.length !== 3) return null;
  const [id, expiry, digest] = parts;
  if (!isUuid(id) || !/^\d{10}$/.test(expiry) || !/^[a-f0-9]{64}$/.test(digest)) return null;
  const expires = Number(expiry);
  const now = Math.floor(Date.now() / 1000);
  if (expires <= now || expires > now + lifetime) return null;
  return timingSafeEqual(Buffer.from(digest, "hex"), signature(secret, owner, input, id, expires))
    ? { id, expires } : null;
}

export async function storeConfirmedText(settings: NonNullable<ReturnType<typeof textImportSettings>>,
                                         owner: Account, input: Input, ticket: { id: string; expires: number }) {
  const content: Content = {
    schemaVersion: 1, source: {},
    blocks: input.paragraphs.map((text, index) => ({
      kind: "paragraph", text, id: String(index + 1), ordinal: index + 1, locator: "line/" + (index + 1),
    })),
  };
  const response = await fetch(new URL("/rest/v1/rpc/import_verified_content_ocf04", settings.url), {
    method: "POST", cache: "no-store", signal: AbortSignal.timeout(12_000),
    headers: { apikey: settings.key, Authorization: "Bearer " + settings.key, "Content-Type": "application/json" },
    body: JSON.stringify({
      p_request: ticket.id, p_expires: ticket.expires, p_owner: owner,
      p_title: input.title, p_original: input.original, p_format: "txt", p_content: content, p_measure: input.measure,
    }),
  });
  if (!response.ok) throw new Error("Storage refused");
  return response.json();
}
