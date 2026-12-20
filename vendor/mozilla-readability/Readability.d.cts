declare class Readability {
  constructor(document: unknown, options?: { charThreshold?: number; maxElemsToParse?: number; disableJSONLD?: boolean });
  parse(): { title: string; content: string; textContent: string; length: number } | null;
}
export = Readability;
