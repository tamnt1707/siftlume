/** A directory handle kept in memory, with the File System Access errors the code relies on. */
export class FakeDir {
  files = new Map<string, string>();
  /** File times: each close() moves the clock, as a real write would. */
  times = new Map<string, number>();
  /** Shared by a folder and its subfolders, so a test does not depend on another. */
  clock: { now: number };
  constructor(
    public name: string,
    clock?: { now: number },
  ) {
    this.clock = clock ?? { now: 1000 };
  }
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
    this.times.delete(name);
  }
  /** Something other than the reader touches the file's time (a sync, a plugin). */
  touch(name: string) {
    this.times.set(name, ++this.clock.now);
  }
  /** The reader edits a note in Obsidian. */
  edit(name: string, text: string) {
    this.files.set(name, text);
    this.times.set(name, ++this.clock.now);
  }
  async getDirectoryHandle(name: string, opts?: { create?: boolean }) {
    if (this.files.has(name)) throw new DOMException('file', 'TypeMismatchError');
    let d = this.dirs.get(name);
    if (!d) {
      if (!opts?.create) throw new DOMException('missing', 'NotFoundError');
      d = new FakeDir(name, this.clock);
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
      getFile: async () => ({ lastModified: this.times.get(name) ?? 0, text: async () => this.files.get(name) ?? '' }),
      createWritable: async () => {
        let text = '';
        return {
          write: async (s: string) => {
            if (this.failWrite) throw new DOMException('disk full', 'QuotaExceededError');
            text += s;
          },
          close: async () => {
            this.files.set(name, text);
            this.times.set(name, ++this.clock.now);
          },
          abort: async () => {},
        };
      },
    };
  }
}

export const root = () => new FakeDir('vault') as unknown as FileSystemDirectoryHandle & FakeDir;
