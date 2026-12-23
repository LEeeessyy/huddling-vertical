import { isDeepStrictEqual } from "node:util";
import type { Block, Content } from "./content-blocks";

// Internal typed inputs only. Evidence must come from the trusted caller,
// never from an imported document or a client-supplied success flag.
export type Evidence = {
  independentSource?: boolean;
  completeScope?: boolean;
  storageVerified?: boolean;
  failure?: "restricted" | "unsafe" | "timeout" | "extraction";
};
type Issue = { reason: string; path: string; offset?: number };
type Report = {
  status: "success" | "partial" | "failed" | "unverifiable";
  differences: Issue[];
  unknowns: Issue[];
};

const positive = (n: number) => Number.isSafeInteger(n) && n > 0;

function inspect(doc: Content, side: string, unknowns: Issue[], differences: Issue[]) {
  const byId = new Map<string, Block>();
  const invalid = side === "source" ? unknowns : differences;
  if (doc.legacy || doc.schemaVersion !== 1) unknowns.push({ reason: "schema", path: side });
  for (const [i, b] of doc.blocks.entries()) {
    const path = side + ".blocks[" + i + "]";
    const problem = (reason: string) => invalid.push({ reason, path });
    if (!b.id || !b.locator) problem("missing-identity");
    if (byId.has(b.id)) problem("duplicate-id");
    if (!positive(b.ordinal) || (i && doc.blocks[i-1].ordinal >= b.ordinal)) problem("ordinal");
    const parent = b.parentId === undefined ? undefined : byId.get(b.parentId);
    if (b.parentId !== undefined && !parent) problem("invalid-parent");
    if (b.kind === "caption" && parent?.kind !== "figure" && parent?.kind !== "table") problem("detached-caption");
    if (b.kind === "item" && parent?.kind !== "list") problem("detached-item");
    if (b.kind === "cell" && (parent?.kind !== "table" ||
        ![b.row, b.column, b.rowSpan, b.colSpan].every(positive))) problem("invalid-cell");
    if ("text" in b) {
      for (const link of b.links ?? []) {
        if (!Number.isInteger(link.start) || !Number.isInteger(link.end) ||
            link.start < 0 || link.start >= link.end || link.end > b.text.length || !link.href)
          problem("invalid-link-range");
      }
    }
    if ("offset" in b && b.offset !== undefined &&
        (!parent || !("text" in parent) || !Number.isInteger(b.offset) ||
         b.offset < 0 || b.offset > parent.text.length)) problem("invalid-offset");
    if (b.kind === "unsupported") {
      unknowns.push({ reason: "unsupported", path });
      if (side === "result") differences.push({ reason: "not-preserved", path });
    }
    if ((b.kind === "image" || b.kind === "graph") && !b.assetDigest)
      unknowns.push({ reason: "asset-unverified", path });
    byId.set(b.id, b);
  }
  for (const [i, b] of doc.blocks.entries()) {
    if (b.kind !== "cell") continue;
    for (const id of b.headers) {
      const header = byId.get(id);
      if (header?.kind !== "cell" || !header.header || header.parentId !== b.parentId || id === b.id)
        invalid.push({ reason: "invalid-header", path: side + ".blocks[" + i + "].headers" });
    }
  }
  return byId;
}

// Find the first divergent UTF-16 offset without normalizing whitespace.
function change(a: string, b: string, path: string): Issue {
  let offset = 0;
  while (offset < a.length && a[offset] === b[offset]) offset++;
  const delta = b.length - a.length;
  let reason = "changed";
  if (delta < 0 && a.slice(offset - delta) === b.slice(offset)) reason = "deleted";
  if (delta > 0 && a.slice(offset) === b.slice(offset + delta)) {
    reason = offset >= delta && a.slice(offset - delta, offset) === b.slice(offset, offset + delta)
      ? "duplicated" : "inserted";
  }
  return { reason, path, offset };
}

function compareFields(a: object, b: object, path: string, out: Issue[]) {
  const left = new Map(Object.entries(a));
  const right = new Map(Object.entries(b));
  for (const key of new Set([...left.keys(), ...right.keys()])) {
    const x = left.get(key), y = right.get(key);
    if (isDeepStrictEqual(x, y)) continue;
    const field = path + "." + key;
    if (typeof x === "string" && typeof y === "string") out.push(change(x, y, field));
    else out.push({ path: field, reason: key === "ordinal" ? "order" : "changed" });
  }
}

export function checkFidelity(source: Content | null, result: Content | null,
                              evidence: Evidence = {}): Report {
  const differences: Issue[] = [], unknowns: Issue[] = [];
  if (evidence.failure || !result?.blocks.some(b =>
    ("text" in b && b.kind !== "title" && b.text.trim()) ||
    ((b.kind === "image" || b.kind === "graph") && b.assetDigest) ||
    (b.kind === "formula" && b.expression.trim()))) {
    return { status: "failed", differences: [{ reason: evidence.failure ?? "empty", path: "result" }], unknowns };
  }
  const actual = inspect(result, "result", unknowns, differences);
  if (!source?.blocks.length || source === result || source.blocks === result.blocks ||
      source.blocks.some((block, i) => block === result.blocks[i]) ||
      !evidence.independentSource || source.legacy) {
    unknowns.push({ reason: "no-independent-source", path: "source" });
  } else {
    const expected = inspect(source, "source", unknowns, differences);
    compareFields(source.source, result.source, "metadata", differences);
    let last = 0;
    for (const [i, block] of source.blocks.entries()) {
      const path = "source.blocks[" + i + "]";
      const found = actual.get(block.id);
      if (!found) {
        differences.push({ reason: "missing", path });
        continue;
      }
      if (found.ordinal < last) differences.push({ reason: "order", path });
      last = found.ordinal;
      compareFields(block, found, path, differences);
    }
    for (const [i, b] of result.blocks.entries()) {
      if (!expected.has(b.id)) differences.push({ reason: "added", path: "result.blocks[" + i + "]" });
    }
  }
  if (!evidence.completeScope) unknowns.push({ reason: "scope", path: "source" });
  if (!evidence.storageVerified) unknowns.push({ reason: "storage", path: "result" });
  return { status: differences.length ? "partial" : unknowns.length ? "unverifiable" : "success",
    differences, unknowns };
}
