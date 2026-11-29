import { storage } from '#imports';

/**
 * Which vault note each session was saved to (Save to Obsidian), one storage key per session so
 * two windows saving at once cannot drop each other's record. Kept apart from lib/obsidian-save.ts
 * so lib/history.ts can delete a record with its session without loading the note renderer.
 */
export interface SavedNote {
  /** Vault-relative path without ".md". */
  path: string;
  /** The file's time right after Siftlume wrote it. */
  lastModified: number;
  /** The note as written, without its capture date: a save that changes nothing is skipped. */
  hash: string;
  /** The whole text as written: a later time with other text means the reader edited it. */
  written: string;
}

export const savedNoteItem = (sessionId: string) =>
  storage.defineItem<SavedNote | null>(`local:obsidianNote:${sessionId}`, { fallback: null });
