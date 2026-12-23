// IDs are scoped to a document version and shared across comparison stages.
// All offsets are UTF-16 indices, with an exclusive end.
export type Paragraph = { id: string; ordinal: number; text: string; sourcePage?: number };
type Text = {
  text: string;
  paragraphId?: string;
  links?: readonly { start: number; end: number; href: string }[];
};
type Payload =
  | ({ kind: "paragraph" | "title" | "caption" | "item" | "quote" } & Text)
  | ({ kind: "heading"; level: number } & Text)
  | { kind: "list"; ordered: boolean; start?: number }
  | { kind: "figure" | "table" }
  | ({ kind: "cell"; row: number; column: number; rowSpan: number; colSpan: number;
       group: "head" | "body" | "foot"; header: boolean; headers: readonly string[] } & Text)
  | { kind: "image" | "graph"; src: string; alt?: string; width?: number; height?: number;
      assetDigest?: string; offset?: number }
  | { kind: "formula"; format: string; expression: string; offset?: number }
  | { kind: "unsupported"; reason: string };

export type Block = Payload & {
  id: string;
  ordinal: number;
  parentId?: string;
  locator: string;
};
export type Content = {
  schemaVersion: 1;
  source: { title?: string; author?: string; publishedAt?: string; url?: string; requestedUrl?: string };
  blocks: readonly Block[];
  legacy?: true;
};

// A read-only projection, never a migration or proof of source completeness.
export function fromParagraphs(paragraphs: readonly Paragraph[], title?: string): Content {
  return {
    schemaVersion: 1, legacy: true, source: { title },
    blocks: paragraphs.map(({ id, ordinal, text, sourcePage }) => ({
      kind: "paragraph", id, ordinal, text, paragraphId: id,
      locator: sourcePage === undefined ? "legacy/" + id : "page/" + sourcePage + "/" + id,
    })),
  };
}
