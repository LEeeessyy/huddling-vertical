// Only the active browser tab's memory; never persist a private reading token.
export type ReadingPosition = { paragraphId: string; version: number; offset: number };
export type ImportedReading = {
  document: { id: string; title: string; version: number };
  paragraphs: { id: string; ordinal: number; text: string; sourcePage?: number }[];
  sessionId: string;
  tabToken: string | null;
  analyticsGranted?: boolean;
  accountOwned?: boolean;
  resumePosition?: ReadingPosition | null;
};
let pending: ImportedReading | null = null;
let timeout: ReturnType<typeof setTimeout> | undefined;

export function stageReading(reading: ImportedReading) {
  pending = reading;
  clearTimeout(timeout);
  timeout = setTimeout(() => { pending = null; }, 30_000);
}
export function consumeReading(id: string): ImportedReading | null {
  if (pending?.document.id !== id) return null;
  const reading = pending;
  pending = null;
  clearTimeout(timeout);
  return reading;
}

