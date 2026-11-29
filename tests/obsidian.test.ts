import { describe, expect, it } from 'vitest';
import { VISUAL_SUMMARY_EXAMPLE } from '@/lib/summary-example';
import { CHART_SUMMARY_EXAMPLE } from '@/lib/chart-example';
import {
  buildNote,
  cleanSourceUrl,
  fileNameFromPattern,
  MAX_URI,
  noteLanguage,
  noteUri,
  obsidianUri,
  publishedDate,
} from '@/lib/obsidian';
import { cleanFolder, DEFAULT_OBSIDIAN, normalizeObsidian, sanitizeFileName, tagSlug } from '@/lib/obsidian-settings';

const NOW = new Date(2026, 10, 29, 9, 30);
const source = {
  title: 'EV sales hit a record',
  origin: 'https://www.example.com/ev-sales?utm_source=x&id=7&fbclid=abc',
  author: 'Jane Doe',
  published: '2026-11-20T08:00:00Z',
};

describe('file names', () => {
  it('drops characters Obsidian and Windows refuse', () => {
    expect(sanitizeFileName('A/B: "C" <d> | e? * #f ^g [h]')).toBe('A B C d e f g h');
    expect(sanitizeFileName('tab\there\u0000')).toBe('tab here');
  });

  it('trims dots and spaces at the ends, and renames reserved Windows names', () => {
    expect(sanitizeFileName('  .hidden note. . ')).toBe('hidden note');
    expect(sanitizeFileName('CON')).toBe('_CON');
    expect(sanitizeFileName('nul.txt')).toBe('_nul.txt');
    expect(sanitizeFileName('???')).toBe('Untitled');
  });

  it('cuts at 100 characters without splitting an emoji', () => {
    const long = '🚗'.repeat(150);
    const cut = sanitizeFileName(long);
    expect([...cut]).toHaveLength(100);
    expect(cut).toBe('🚗'.repeat(100));
  });

  it('fills the pattern', () => {
    expect(fileNameFromPattern('{{date}} {{title}}', { date: '2026-11-29', title: 'A: B', site: 'x.com' })).toBe(
      '2026-11-29 A B',
    );
    expect(fileNameFromPattern('{{site}} - {{ Title }} {{nope}}', { date: 'd', title: 'T', site: 'x.com' })).toBe(
      'x.com - T',
    );
  });

  it('keeps the folder inside the vault', () => {
    expect(cleanFolder('/3-Resources//Articles/')).toBe('3-Resources/Articles');
    expect(cleanFolder('../../etc/./x')).toBe('etc/x');
    expect(cleanFolder('a\\b')).toBe('a/b');
    expect(cleanFolder('')).toBe('');
  });
});

describe('values', () => {
  it('removes tracking parameters only', () => {
    expect(cleanSourceUrl(source.origin)).toBe('https://www.example.com/ev-sales?id=7');
    expect(cleanSourceUrl('https://x.com/a?ref=hn&gclid=1&mc_eid=2&page=2#top')).toBe('https://x.com/a?page=2#top');
    expect(cleanSourceUrl('report.pdf')).toBe('report.pdf');
    expect(cleanSourceUrl('https://synteq.com/blogs/x?via=dailydev')).toBe('https://synteq.com/blogs/x');
    expect(cleanSourceUrl('https://youtu.be/abc?si=XyZ&t=42')).toBe('https://youtu.be/abc?t=42');
    expect(cleanSourceUrl('https://x.com/a?source=docs&_hsenc=1&mkt_tok=2')).toBe('https://x.com/a?source=docs');
  });

  it('makes tags lowercase words joined by hyphens, in any script', () => {
    expect(tagSlug('Electric vehicles')).toBe('electric-vehicles');
    expect(tagSlug('#Xe điện')).toBe('xe-điện');
    expect(tagSlug('AI & ML!')).toBe('ai-ml');
    expect(tagSlug('机器学习')).toBe('机器学习');
  });

  it('reads publication dates', () => {
    expect(publishedDate('2026-11-20T08:00:00Z')).toBe('2026-11-20');
    expect(publishedDate('November 3, 2026')).toBe('2026-11-03');
    expect(publishedDate('soon')).toBeUndefined();
    expect(publishedDate(undefined)).toBeUndefined();
  });

  it('normalizes stored settings', () => {
    expect(normalizeObsidian(undefined)).toEqual(DEFAULT_OBSIDIAN);
    const o = normalizeObsidian({ folder: '/a/../b/', tags: ['Read Later', 'read-later', ''], method: 'x' as never });
    expect(o.folder).toBe('a/b');
    expect(o.tags).toEqual(['read-later']);
    expect(o.method).toBe('uri');
    expect(normalizeObsidian({ method: 'folder', openAfterSave: false })).toMatchObject({
      method: 'folder',
      openAfterSave: false,
    });
    expect(normalizeObsidian({}).openAfterSave).toBe(true);
  });

  it('picks the heading language', () => {
    expect(noteLanguage('auto', 'Vietnamese')).toBe('vi');
    expect(noteLanguage('auto', 'Chinese (Traditional)')).toBe('zh-TW');
    // Italian has no interface: the interface language (English in tests).
    expect(noteLanguage('auto', 'Italian')).toBe('en');
    expect(noteLanguage('auto', 'auto')).toBe('en');
    expect(noteLanguage('ja', 'Vietnamese')).toBe('ja');
  });
});

describe('buildNote', () => {
  const note = buildNote({
    program: VISUAL_SUMMARY_EXAMPLE,
    source,
    settings: { ...DEFAULT_OBSIDIAN, folder: '3-Resources/Articles', tags: ['siftlume', 'reading'] },
    outputLanguage: 'English',
    now: NOW,
  });
  const [, front, body] = note.markdown.split(/^---$/m);

  it('names the file from the pattern, inside the folder', () => {
    expect(note.path).toBe('3-Resources/Articles/2026-11-29 EV sales hit a record');
    expect(note.fileName).toBe('2026-11-29 EV sales hit a record.md');
  });

  it('writes the common properties only', () => {
    expect(front).toBe(
      [
        '',
        'type: article',
        'title: "EV sales hit a record"',
        'source: "https://www.example.com/ev-sales?id=7"',
        'site: "example.com"',
        'author: "Jane Doe"',
        'published: 2026-11-20',
        'captured: 2026-11-29',
        'via: siftlume',
        'topics: ["electric-vehicles", "batteries", "china"]',
        'tags: ["article", "siftlume", "reading"]',
        '',
      ].join('\n'),
    );
    expect(front).not.toMatch(/status|product/);
  });

  it('puts the sections in order, quotes last, with empty notes at the end', () => {
    const order = [
      '## TL;DR',
      '## Key points',
      '### Key figures',
      '17M',
      '### How we got here',
      '## Quotes',
      '## My notes',
    ].map((s) => body!.indexOf(s));
    expect(order.every((i) => i >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(body).toContain('Cheaper batteries pushed EV sales up 35% in 2025.');
    expect(body).toContain('- China buys 6 in 10 EVs — Local brands dominate on price');
    expect(body).toContain('> “sales grew 35 percent year over year”');
    expect(body!.trimEnd().endsWith('## My notes')).toBe(true);
  });

  it('leaves out follow-ups, tags and OpenUI syntax', () => {
    expect(body).not.toContain('Which brands lead?');
    expect(body).not.toContain('`Batteries`');
    expect(body).not.toMatch(/\w+ = [A-Z]\w*\(/);
  });

  it('writes headings in the summary language', () => {
    const vi = buildNote({
      program: VISUAL_SUMMARY_EXAMPLE,
      source,
      settings: DEFAULT_OBSIDIAN,
      outputLanguage: 'Vietnamese',
      now: NOW,
    });
    for (const h of ['## TL;DR', '## Ý chính', '## Trích dẫn', '## Ghi chú của mình']) expect(vi.markdown).toContain(h);
    expect(vi.path).toBe('Siftlume/2026-11-29 EV sales hit a record');
  });

  it('escapes the title and leaves out what a file does not have', () => {
    const file = buildNote({
      program: CHART_SUMMARY_EXAMPLE,
      source: { title: 'Q3 "final".pdf', origin: 'Q3 "final".pdf' },
      settings: { ...DEFAULT_OBSIDIAN, folder: '' },
      now: NOW,
    });
    expect(file.markdown).toMatch(/^title: "Acme Q3 earnings[^"\n]*"$/m);
    expect(file.markdown).not.toMatch(/^(source|site|author|published):/m);
    expect(file.markdown).toContain('topics: []');
    expect(file.path.startsWith('2026-11-29 Acme Q3 earnings')).toBe(true);
  });
});

describe('obsidian:// links', () => {
  it('percent-encodes every value, spaces as %20', () => {
    const uri = obsidianUri('My Vault', 'Siftlume/2026 A&B', '# Hi\n+1');
    expect(uri).toBe('obsidian://new?vault=My%20Vault&file=Siftlume%2F2026%20A%26B&content=%23%20Hi%0A%2B1');
  });

  it('leaves the vault out when it is empty, and never overwrites', () => {
    const uri = obsidianUri('', 'a', { clipboard: true });
    expect(uri).toBe('obsidian://new?file=a&clipboard=true');
    expect(uri).not.toContain('overwrite');
  });

  it('switches to the clipboard for long notes', () => {
    const short = { path: 'a', fileName: 'a.md', markdown: 'short' };
    expect(noteUri(DEFAULT_OBSIDIAN, short).viaClipboard).toBe(false);
    const long = { ...short, markdown: 'x'.repeat(MAX_URI) };
    const res = noteUri(DEFAULT_OBSIDIAN, long);
    expect(res.viaClipboard).toBe(true);
    expect(res.uri).not.toContain('content=');
  });
});

describe('review fixes', () => {
  it('keeps the frontmatter valid YAML whatever the title or author holds', () => {
    const n = buildNote({
      program: VISUAL_SUMMARY_EXAMPLE,
      source: { ...source, author: 'Ev\u007fil\u0085 A B\n---\nstatus: x' },
      settings: DEFAULT_OBSIDIAN,
      now: NOW,
    });
    const author = n.markdown.split('\n').find((l) => l.startsWith('author:'))!;
    expect(author).toBe('author: "Ev il  A B\\n---\\nstatus: x"');
    expect(n.markdown.match(/^---$/gm)).toHaveLength(2);
  });

  it('accepts only real publication days', () => {
    expect(publishedDate('2024-99-99')).toBeUndefined();
    expect(publishedDate('2024-02-30')).toBeUndefined();
    expect(publishedDate('2024-02-29T10:00')).toBe('2024-02-29');
  });

  it('drops tags made only of digits', () => {
    expect(tagSlug('2024')).toBe('');
    expect(tagSlug('2024 elections')).toBe('2024-elections');
  });

  it('cleans the folder and vault even when the settings were not normalized', () => {
    const n = buildNote({
      program: VISUAL_SUMMARY_EXAMPLE,
      source,
      settings: { ...DEFAULT_OBSIDIAN, folder: '../../x/' },
      now: NOW,
    });
    expect(n.path).toBe('x/2026-11-29 EV sales hit a record');
    expect(noteUri({ ...DEFAULT_OBSIDIAN, vault: ' My Vault ' }, n).uri).toContain('vault=My%20Vault&');
  });

  it('leaves out a source that does not parse', () => {
    const n = buildNote({
      program: VISUAL_SUMMARY_EXAMPLE,
      source: { title: 'x', origin: 'http://[' },
      settings: DEFAULT_OBSIDIAN,
      now: NOW,
    });
    expect(n.markdown).not.toMatch(/^(source|site):/m);
  });

  it('puts block labels back in the interface language after a note in another one', async () => {
    const { programToMarkdown } = await import('@/lib/markdown');
    buildNote({
      program: VISUAL_SUMMARY_EXAMPLE,
      source,
      settings: DEFAULT_OBSIDIAN,
      outputLanguage: 'Vietnamese',
      now: NOW,
    });
    expect(programToMarkdown(VISUAL_SUMMARY_EXAMPLE, source)).toContain('min read');
  });
});

describe('model prose outside the summary', () => {
  it('goes with the TL;DR, never after the last block', () => {
    const n = buildNote({
      program: VISUAL_SUMMARY_EXAMPLE,
      prose: 'An overview the model wrote outside the program.',
      source,
      settings: DEFAULT_OBSIDIAN,
      now: NOW,
    });
    const md = n.markdown;
    const tldr = md.indexOf('## TL;DR');
    const prose = md.indexOf('An overview the model wrote');
    expect(prose).toBeGreaterThan(tldr);
    expect(prose).toBeLessThan(md.indexOf('## Key points'));
  });
});

describe('blocks without a heading', () => {
  it('get one, in the note language, so they do not run on from the section before', () => {
    const program = `root = Card([hero, numbers, steps])
hero = SummaryHero("GPUI Kit", "A Rust UI kit.")
numbers = KeyNumbers([KeyNumber("75+", "components")])
steps = Steps([StepsItem("Add the crate", "Add it to Cargo.toml.")])`;
    const vi = buildNote({ program, source, settings: DEFAULT_OBSIDIAN, outputLanguage: 'Vietnamese', now: NOW });
    const md = vi.markdown;
    expect(md).toMatch(/### Số liệu chính\n\n- \*\*75\+\*\* components/);
    expect(md).toMatch(/### Các bước\n\n1\. \*\*Add the crate\*\*/);
  });
});
