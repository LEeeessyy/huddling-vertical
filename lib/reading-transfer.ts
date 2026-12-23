import type { Content } from "./content-blocks";

// Only the active browser tab's memory; never persist a private reading token.
export type ReadingPosition = { paragraphId: string; version: number; offset: number };
export type ImportedReading = {
  document: { id: string; title: string; version: number };
  paragraphs: { id: string; ordinal: number; text: string; sourcePage?: number }[];
  content?: Content;
  blockParagraphIds?: Record<string, string>;
  sessionId: string;
  tabToken: string | null;
  analyticsGranted?: boolean;
  accountOwned?: boolean;
  resumePosition?: ReadingPosition | null;
};

export type ImportProps = { onRead: (reading: ImportedReading) => void };
