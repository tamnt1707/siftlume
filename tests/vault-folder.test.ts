import { describe, expect, it } from 'vitest';
import { ensureWriteAccess, freeName, isVaultRoot, listFolders, writeNote } from '@/lib/vault-folder';
import { effectiveMethod } from '@/lib/obsidian-settings';

/** A directory handle kept in memory, with the File System Access errors the code relies on. */
class FakeDir {
  files = new Map<string, string>();
  dirs = new Map<string, FakeDir>();
  /** Makes the next write fail, as a full disk or a revoked permission would. */
  failWrite = false;
  kind = 'directory' as const;
  async *values() {
    for (const d of this.dirs.values()) yield d;
    for (const name of this.files.keys()) yield { kind: 'file' as const, name };
  }
  async removeEntry(name: string) {
    this.files.delete(name);
  }
  constructor(public name: string) {}
  async getDirectoryHandle(name: string, opts?: { create?: boolean }) {
    if (this.files.has(name)) throw new DOMException('file', 'TypeMismatchError');
    let d = this.dirs.get(name);
    if (!d) {
      if (!opts?.create) throw new DOMException('missing', 'NotFoundError');
      d = new FakeDir(name);
      this.dirs.set(name, d);
    }
    return d;
  }
  async getFileHandle(name: string, opts?: { create?: boolean }) {
    if (this.dirs.has(name)) throw new DOMException('dir', 'TypeMismatchError');
    if (!this.files.has(name)) {
      if (!opts?.create) throw new DOMException('missing', 'NotFoundError');
      this.files.set(name, '');
    }
    return {
      createWritable: async () => {
        let text = '';
        return {
          write: async (s: string) => {
            if (this.failWrite) throw new DOMException('disk full', 'QuotaExceededError');
            text += s;
          },
          close: async () => void this.files.set(name, text),
          abort: async () => {},
        };
      },
    };
  }
}

const root = () => new FakeDir('vault') as unknown as FileSystemDirectoryHandle & FakeDir;

describe('writing a note into the vault folder', () => {
  it('creates missing folders and writes the .md file', async () => {
    const vault = root();
    const path = await writeNote(vault, '3-Resources/Articles/2026-11-29 Note', '# Hi');
    expect(path).toBe('3-Resources/Articles/2026-11-29 Note');
    const articles = vault.dirs.get('3-Resources')!.dirs.get('Articles')!;
    expect(articles.files.get('2026-11-29 Note.md')).toBe('# Hi');
  });

  it('never overwrites: a taken name gets a number', async () => {
    const vault = root();
    expect(await writeNote(vault, 'Note', 'one')).toBe('Note');
    expect(await writeNote(vault, 'Note', 'two')).toBe('Note 1');
    expect(await writeNote(vault, 'Note', 'three')).toBe('Note 2');
    expect(vault.files.get('Note.md')).toBe('one');
    expect(vault.files.get('Note 1.md')).toBe('two');
  });

  it('treats a folder with the same name as taken', async () => {
    const vault = root();
    vault.dirs.set('Note.md', new FakeDir('Note.md'));
    expect(await freeName(vault, 'Note')).toBe('Note 1.md');
  });

  it('writes at the vault root when there is no folder', async () => {
    const vault = root();
    expect(await writeNote(vault, 'A note', 'x')).toBe('A note');
    expect(vault.files.has('A note.md')).toBe(true);
  });
});

describe('vault folder edge cases', () => {
  it('leaves no empty note behind when the write fails', async () => {
    const vault = root();
    vault.failWrite = true;
    await expect(writeNote(vault, 'Note', 'x')).rejects.toThrow('disk full');
    expect(vault.files.size).toBe(0);
  });

  it('knows a vault root by its .obsidian folder', async () => {
    const vault = root();
    expect(await isVaultRoot(vault)).toBe(false);
    vault.dirs.set('.obsidian', new FakeDir('.obsidian'));
    expect(await isVaultRoot(vault)).toBe(true);
  });

  it('asks for write access only when it is not granted yet', async () => {
    const asked: string[] = [];
    const handle = (query: PermissionState, answer: PermissionState) =>
      ({
        queryPermission: async () => query,
        requestPermission: async () => (asked.push('request'), answer),
      }) as unknown as FileSystemDirectoryHandle;
    expect(await ensureWriteAccess(handle('granted', 'denied'))).toBe(true);
    expect(asked).toEqual([]);
    expect(await ensureWriteAccess(handle('prompt', 'granted'))).toBe(true);
    expect(await ensureWriteAccess(handle('prompt', 'denied'))).toBe(false);
    expect(asked).toEqual(['request', 'request']);
  });

  it('sends a link where the browser has no folder picker', () => {
    expect(effectiveMethod('folder', false)).toBe('uri');
    expect(effectiveMethod('folder', true)).toBe('folder');
    expect(effectiveMethod('download', false)).toBe('download');
  });
});

describe('listing the vault folders', () => {
  it('lists folders as vault paths, sorted, without hidden ones or files', async () => {
    const vault = root();
    await writeNote(vault, '3-Resources/Articles/a', 'x');
    await writeNote(vault, '0-Inbox/b', 'x');
    await vault.getDirectoryHandle('.obsidian', { create: true });
    await vault.getDirectoryHandle('.trash', { create: true });
    expect(await listFolders(vault)).toEqual(['0-Inbox', '3-Resources', '3-Resources/Articles']);
  });

  it('stops at the depth and count limits', async () => {
    const vault = root();
    await writeNote(vault, 'a/b/c/d/e/note', 'x');
    expect(await listFolders(vault, 2)).toEqual(['a', 'a/b']);
    expect(await listFolders(vault, 9, 3)).toEqual(['a', 'a/b', 'a/b/c']);
  });
});
