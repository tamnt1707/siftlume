import { beforeEach, describe, expect, it } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { saveToVault } from '@/lib/obsidian-save';
import { savedNoteItem } from '@/lib/obsidian-records';
import { deleteSession, saveSession, type Session } from '@/lib/history';
import { root } from './fake-dir';

const note = (body: string, { captured = '2026-11-29', path = 'Siftlume/2026-11-29 Title' } = {}) => ({
  path,
  fileName: `${path.split('/').pop()}.md`,
  markdown: `---\ncaptured: ${captured}\n---\n\n${body}`,
});
const files = (vault: ReturnType<typeof root>, folder = 'Siftlume') => [...vault.dirs.get(folder)!.files.keys()];

describe('saving a session into the vault', () => {
  beforeEach(() => fakeBrowser.reset());

  it('creates the note once, then updates that same note when the summary changes', async () => {
    const vault = root();
    expect(await saveToVault(vault, 's1', note('first'))).toEqual({
      status: 'created',
      path: 'Siftlume/2026-11-29 Title',
    });
    expect(await saveToVault(vault, 's1', note('refined'))).toEqual({
      status: 'updated',
      path: 'Siftlume/2026-11-29 Title',
    });
    expect(files(vault)).toEqual(['2026-11-29 Title.md']);
    expect(vault.dirs.get('Siftlume')!.files.get('2026-11-29 Title.md')).toContain('refined');
  });

  it('skips a save that changes nothing, even on another day', async () => {
    const vault = root();
    await saveToVault(vault, 's1', note('same'));
    expect((await saveToVault(vault, 's1', note('same', { captured: '2026-11-30' }))).status).toBe('unchanged');
  });

  it('leaves a note the reader edited in Obsidian alone', async () => {
    const vault = root();
    await saveToVault(vault, 's1', note('first'));
    vault.dirs.get('Siftlume')!.edit('2026-11-29 Title.md', 'my own notes');
    expect((await saveToVault(vault, 's1', note('refined'))).status).toBe('edited');
    expect(vault.dirs.get('Siftlume')!.files.get('2026-11-29 Title.md')).toBe('my own notes');
  });

  it('does not take a touched time for an edit', async () => {
    const vault = root();
    await saveToVault(vault, 's1', note('first'));
    vault.dirs.get('Siftlume')!.touch('2026-11-29 Title.md');
    expect((await saveToVault(vault, 's1', note('refined'))).status).toBe('updated');
  });

  it('writes a new note when the old one was moved or deleted', async () => {
    const vault = root();
    await saveToVault(vault, 's1', note('first'));
    await vault.dirs.get('Siftlume')!.removeEntry('2026-11-29 Title.md');
    expect((await saveToVault(vault, 's1', note('again'))).status).toBe('created');
  });

  it('never writes another session over a note: it gets its own name', async () => {
    const vault = root();
    await saveToVault(vault, 's1', note('one'));
    expect(await saveToVault(vault, 's2', note('two'))).toEqual({
      status: 'created',
      path: 'Siftlume/2026-11-29 Title 1',
    });
    // The numbered note is still this session's own: later changes update it.
    expect((await saveToVault(vault, 's2', note('two, refined'))).status).toBe('updated');
  });

  it('keeps a title that ends in a number', async () => {
    const vault = root();
    const top = { path: 'Siftlume/Top 10' };
    await saveToVault(vault, 's1', note('one', top));
    expect((await saveToVault(vault, 's1', note('two', top))).status).toBe('updated');
  });

  it('writes a new note for a click when the old one was edited, and keeps updating that one', async () => {
    const vault = root();
    await saveToVault(vault, 's1', note('first'));
    vault.dirs.get('Siftlume')!.edit('2026-11-29 Title.md', 'my own notes');
    expect(await saveToVault(vault, 's1', note('first'), 'new')).toEqual({
      status: 'created',
      path: 'Siftlume/2026-11-29 Title 1',
    });
    expect(vault.dirs.get('Siftlume')!.files.get('2026-11-29 Title.md')).toBe('my own notes');
    expect((await saveToVault(vault, 's1', note('again'))).status).toBe('updated');
  });

  it('follows a folder changed in Settings', async () => {
    const vault = root();
    await saveToVault(vault, 's1', note('first'));
    expect(await saveToVault(vault, 's1', note('first', { path: 'Inbox/2026-11-29 Title' }))).toEqual({
      status: 'created',
      path: 'Inbox/2026-11-29 Title',
    });
  });

  it('creates one note when an automatic save and a click race', async () => {
    const vault = root();
    const [a, b] = await Promise.all([saveToVault(vault, 's1', note('x')), saveToVault(vault, 's1', note('x'), 'new')]);
    expect([a.status, b.status]).toEqual(['created', 'unchanged']);
    expect(files(vault)).toEqual(['2026-11-29 Title.md']);
  });

  it('forgets the note record with its session', async () => {
    const vault = root();
    const session = {
      id: 's1',
      createdAt: 1,
      updatedAt: 1,
      source: { kind: 'text', title: 'x', content: 'x', truncated: false },
      summary: null,
      qa: [],
    } as Session;
    await saveSession(session);
    await saveToVault(vault, 's1', note('x'));
    expect(await savedNoteItem('s1').getValue()).not.toBeNull();
    await deleteSession('s1');
    expect(await savedNoteItem('s1').getValue()).toBeNull();
  });
});
