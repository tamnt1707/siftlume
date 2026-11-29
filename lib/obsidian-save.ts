import { buildNote, type Note } from './obsidian';
import { readStored, type Session } from './history';
import { savedNoteItem, type SavedNote } from './obsidian-records';
import type { Settings } from './settings';
import { fileAt, overwrite, writeNote } from './vault-folder';

/**
 * Saving a session's note into the vault folder: a new note the first time (never over another
 * note), then the same note again when the summary changes, so refining does not add "… 1.md",
 * "… 2.md". A note the reader edited in Obsidian since is never overwritten.
 */

/** FNV-1a: enough to tell two versions of a note apart. */
export function textHash(s: string) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(36);
}

/** The note text without the capture date, which changes from one day to the next. */
const comparable = (markdown: string) => markdown.replace(/^captured: .*$/m, '');

/** "Folder/2026-11-29 Title 2" → "Folder/2026-11-29 Title": the path before a duplicate number. */
const basePath = (path: string) => path.replace(/ \d+$/, '');

export type SaveResult =
  | { status: 'created' | 'updated'; path: string }
  /** Nothing changed since the last save. */
  | { status: 'unchanged'; path: string }
  /** The reader edited the note in Obsidian: not overwritten. */
  | { status: 'edited'; path: string };

/** One save at a time per session: an automatic save and a click must not both create a note. */
const queue = new Map<string, Promise<unknown>>();

export function saveToVault(
  root: FileSystemDirectoryHandle,
  sessionId: string,
  note: Note,
  /** An edited note: "skip" leaves it (automatic saves), "new" writes another note (a click). */
  ifEdited: 'skip' | 'new' = 'skip',
): Promise<SaveResult> {
  const run = (queue.get(sessionId) ?? Promise.resolve())
    .catch(() => {})
    .then(() => save(root, sessionId, note, ifEdited));
  queue.set(sessionId, run);
  void run.finally(() => queue.get(sessionId) === run && queue.delete(sessionId)).catch(() => {});
  return run;
}

async function save(
  root: FileSystemDirectoryHandle,
  sessionId: string,
  note: Note,
  ifEdited: 'skip' | 'new',
): Promise<SaveResult> {
  const item = savedNoteItem(sessionId);
  const prev = await item.getValue();
  const hash = textHash(comparable(note.markdown));

  // The folder or file name in Settings changed since: the note goes where they now say.
  if (prev && (prev.path === note.path || basePath(prev.path) === note.path)) {
    const file = await fileAt(root, prev.path);
    if (file) {
      const current = await file.getFile();
      // Edited means other text: a sync or plugin touching the file's time alone is not an edit.
      const edited = current.lastModified !== prev.lastModified && (await current.text()) !== prev.written;
      if (edited) {
        if (ifEdited === 'skip') return { status: 'edited', path: prev.path };
      } else {
        if (prev.hash === hash) return { status: 'unchanged', path: prev.path };
        await overwrite(file, note.markdown);
        await remember(item, root, prev.path, hash, note.markdown);
        return { status: 'updated', path: prev.path };
      }
    }
    // Moved or deleted in Obsidian, or edited there and saved again by hand: a new note.
  }

  const path = await writeNote(root, note.path, note.markdown);
  // The note is written: a failure keeping track of it only costs a duplicate later.
  await remember(item, root, path, hash, note.markdown).catch((e) => console.error(e));
  return { status: 'created', path };
}

async function remember(
  item: ReturnType<typeof savedNoteItem>,
  root: FileSystemDirectoryHandle,
  path: string,
  hash: string,
  written: string,
) {
  const file = await fileAt(root, path);
  const record: SavedNote = { path, hash, written, lastModified: file ? (await file.getFile()).lastModified : 0 };
  await item.setValue(record);
}

/** The note for a session's current summary, as the result toolbar shows it. */
export function noteForSession(session: Session, settings: Settings): Note {
  const { content, context } = readStored(session.summary);
  return buildNote({
    program: content,
    prose: context.note,
    source: session.source,
    settings: settings.obsidian,
    outputLanguage: session.options?.language ?? settings.language,
  });
}
