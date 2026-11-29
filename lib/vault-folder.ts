/**
 * The Obsidian vault folder the reader picked (Settings → Obsidian → Choose vault folder), to write
 * notes straight into it with the File System Access API (Chromium only). The directory handle
 * lives in IndexedDB, the only storage that keeps handles; it is shared by every extension page.
 *
 * Writing the file ourselves avoids what obsidian:// leaves undocumented: missing folders are
 * created here, an existing note is never touched (the new one gets " 1", " 2"…), and a long
 * note needs no clipboard.
 */

export const canPickFolder = () => typeof window !== 'undefined' && typeof window.showDirectoryPicker === 'function';

const DB = 'siftlume';
const STORE = 'handles';
const KEY = 'obsidianVault';

function db(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function tx<T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const d = await db();
  try {
    return await new Promise<T>((resolve, reject) => {
      const req = run(d.transaction(STORE, mode).objectStore(STORE));
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  } finally {
    d.close();
  }
}

export async function getVaultFolder(): Promise<FileSystemDirectoryHandle | null> {
  if (typeof indexedDB === 'undefined') return null;
  return ((await tx('readonly', (s) => s.get(KEY))) as FileSystemDirectoryHandle | undefined) ?? null;
}

/**
 * Opens the folder picker. Call it directly in a click handler, before any await: Chrome needs
 * the click's user activation. Resolves null when the reader cancels.
 */
export async function pickVaultFolder(): Promise<FileSystemDirectoryHandle | null> {
  if (!window.showDirectoryPicker) return null;
  let handle: FileSystemDirectoryHandle;
  try {
    handle = await window.showDirectoryPicker({ id: 'obsidian-vault', mode: 'readwrite', startIn: 'documents' });
  } catch (e) {
    if ((e as DOMException).name === 'AbortError') return null;
    throw e;
  }
  await tx('readwrite', (s) => s.put(handle, KEY));
  return handle;
}

/** Whether the folder is a vault's root (it holds Obsidian's .obsidian folder). */
export async function isVaultRoot(handle: FileSystemDirectoryHandle): Promise<boolean> {
  try {
    await handle.getDirectoryHandle('.obsidian');
    return true;
  } catch {
    return false;
  }
}

/**
 * Write access to the folder. Chrome keeps it while the extension is open and asks again after a
 * restart (unless the reader chose "Allow on every visit"); asking needs the click's activation,
 * so call this first in the handler, with a handle loaded beforehand.
 */
export async function ensureWriteAccess(handle: FileSystemDirectoryHandle): Promise<boolean> {
  const mode = { mode: 'readwrite' } as const;
  if ((await handle.queryPermission(mode)) === 'granted') return true;
  return (await handle.requestPermission(mode)) === 'granted';
}

/** A folder handle, created level by level when it does not exist. */
async function subfolder(root: FileSystemDirectoryHandle, path: string) {
  let dir = root;
  for (const part of path.split('/').filter(Boolean)) dir = await dir.getDirectoryHandle(part, { create: true });
  return dir;
}

async function exists(dir: FileSystemDirectoryHandle, name: string) {
  try {
    await dir.getFileHandle(name);
    return true;
  } catch (e) {
    const err = (e as DOMException).name;
    if (err === 'NotFoundError') return false;
    // A folder with that name: the name is taken too.
    if (err === 'TypeMismatchError') return true;
    throw e;
  }
}

/** "Name.md", or "Name 1.md", "Name 2.md"… when taken: an existing note is never overwritten. */
export async function freeName(dir: FileSystemDirectoryHandle, base: string, ext = '.md') {
  for (let i = 0; i < 1000; i++) {
    const name = `${base}${i ? ` ${i}` : ''}${ext}`;
    if (!(await exists(dir, name))) return name;
  }
  throw new Error('No free file name');
}

/**
 * Writes the note into the vault. `path` is the vault-relative path without ".md" (lib/obsidian.ts
 * buildNote). Resolves the path actually written, without ".md", for opening it in Obsidian.
 */
export async function writeNote(root: FileSystemDirectoryHandle, path: string, markdown: string) {
  const parts = path.split('/');
  const base = parts.pop()!;
  const folder = parts.join('/');
  const dir = await subfolder(root, folder);
  const name = await freeName(dir, base);
  const file = await dir.getFileHandle(name, { create: true });
  let out: FileSystemWritableFileStream;
  try {
    out = await file.createWritable();
  } catch (e) {
    // Leave no empty note behind: the caller downloads the note instead.
    await dir.removeEntry(name).catch(() => {});
    throw e;
  }
  try {
    await out.write(markdown);
  } catch (e) {
    await out.abort().catch(() => {});
    await dir.removeEntry(name).catch(() => {});
    throw e;
  }
  await out.close();
  return (folder ? `${folder}/${name}` : name).replace(/\.md$/, '');
}
