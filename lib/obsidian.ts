import { nodesToMarkdown, parseProgram } from './markdown';
import i18n, { matchLanguage } from './i18n';
import { cleanFolder, sanitizeFileName, tagSlug, type ObsidianSettings } from './obsidian-settings';
import { speechTagFor } from './languages';
import type { SessionSource } from './history';

/**
 * Save to Obsidian: a summary as a Markdown note in the reader's own vault, through an
 * obsidian:// link (no plugin needed) or as a downloaded .md file. Everything about where it
 * goes is the reader's choice (Settings → Obsidian): Siftlume knows nothing about their vault.
 */

// ── Names and values ─────────────────────────────────────────────────────────────

/**
 * Query parameters that only say where a reader came from or which campaign sent them. Generic
 * names a page may need (source, id, s) are left alone.
 */
const TRACKING =
  /^(utm_.+|via|ref|ref_src|ref_url|referrer|fbclid|gclid|dclid|gbraid|wbraid|msclkid|yclid|twclid|ttclid|li_fat_id|igshid|si|mc_eid|mc_cid|_hsenc|_hsmi|mkt_tok|oly_enc_id|oly_anon_id|vero_id|__s)$/i;

/** The source URL without tracking parameters; anything that is not http(s) is returned as is. */
export function cleanSourceUrl(url: string): string {
  try {
    const u = new URL(url);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return url;
    for (const key of [...u.searchParams.keys()]) if (TRACKING.test(key)) u.searchParams.delete(key);
    return u.toString();
  } catch {
    return url;
  }
}

/** YYYY-MM-DD in local time. */
export const isoDate = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** A publication date as YYYY-MM-DD, or undefined when it cannot be read. */
export function publishedDate(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const ymd = /^(\d{4})-(\d{2})-(\d{2})/.exec(value.trim());
  if (ymd) {
    // Only a real day: "2024-99-99" would be read by YAML as some other date.
    const [, y, m, d] = ymd;
    const date = isoDate(new Date(Number(y), Number(m) - 1, Number(d)));
    return date === `${y}-${m}-${d}` ? date : undefined;
  }
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? undefined : isoDate(d);
}

/**
 * A YAML double-quoted scalar (JSON strings are valid YAML). Characters YAML does not allow in a
 * document, which JSON leaves as they are (DEL, C1 controls, line/paragraph separators,
 * noncharacters), become spaces: one of them makes Obsidian reject all the properties.
 */
const q = (s: string) => JSON.stringify(s.replace(/[\u007f-\u009f\u2028\u2029\ufffe\uffff]/g, ' '));

/** Fills {{date}}, {{title}} and {{site}}; unknown placeholders are left out. */
export function fileNameFromPattern(pattern: string, vars: { date: string; title: string; site: string }): string {
  const filled = pattern.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, k: string) => {
    const v = (vars as Record<string, string>)[k.toLowerCase()];
    return v ?? '';
  });
  return sanitizeFileName(filled);
}

/**
 * Headings in the summary's language when the interface has it, otherwise in the interface's.
 * The output language is stored by name ("Vietnamese"); "auto" is the source's own language,
 * which is not known here.
 */
export function noteLanguage(setting: ObsidianSettings['headingLanguage'], outputLanguage: string | undefined) {
  if (setting !== 'auto') return setting;
  return matchLanguage(speechTagFor(outputLanguage)) ?? matchLanguage(i18n.language) ?? 'en';
}

// ── The note ─────────────────────────────────────────────────────────────────────

type Node = { type?: string; typeName?: string; props?: Record<string, unknown> };
const isNode = (v: unknown): v is Node => Boolean(v && typeof v === 'object' && (v as Node).type === 'element');
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/** The summary's top-level blocks, in reading order. */
function topBlocks(program: string): Node[] {
  const root = parseProgram(program);
  const nodes = isNode(root) && root.typeName === 'Card' ? list(root.props?.children) : list(root);
  return nodes.filter(isNode);
}

const CHARTS = new Set([
  'BarChart',
  'LineChart',
  'AreaChart',
  'HorizontalBarChart',
  'RadarChart',
  'PieChart',
  'RadialChart',
  'SingleStackedBarChart',
  'BarList',
]);

/** The heading for a block that has none (a key of session.obsidian.blocks). */
export function blockLabel(typeName: string | undefined) {
  if (typeName === 'KeyNumbers') return 'keyNumbers';
  if (typeName === 'Steps') return 'steps';
  if (typeName === 'Checklist' || typeName === 'ActionItems') return 'actions';
  if (typeName === 'Table' || typeName === 'Comparison') return 'table';
  if (typeName === 'Timeline') return 'timeline';
  if (typeName === 'Diagram') return 'diagram';
  if (CHARTS.has(typeName ?? '')) return 'data';
  return 'details';
}

export interface NoteInput {
  program: string;
  /** Prose the model wrote outside the summary, if any. */
  prose?: string;
  source: Pick<SessionSource, 'title' | 'origin' | 'author' | 'published'>;
  settings: ObsidianSettings;
  /** The summary's output language (Settings name, e.g. "Vietnamese", or "auto"). */
  outputLanguage?: string;
  now?: Date;
}

export interface Note {
  /** Path inside the vault, with the folder, without ".md". */
  path: string;
  /** File name with ".md", for a download. */
  fileName: string;
  markdown: string;
}

/** The cleaned source URL when it is a web address that parses, else undefined. */
function webUrl(origin: string | undefined) {
  if (!origin || !/^https?:/i.test(origin)) return undefined;
  try {
    return new URL(cleanSourceUrl(origin)).toString();
  } catch {
    return undefined;
  }
}

export function buildNote({ program, prose, source, settings, outputLanguage, now = new Date() }: NoteInput): Note {
  const lng = noteLanguage(settings.headingLanguage, outputLanguage);
  const h = i18n.getFixedT(lng, 'session');
  const blocks = topBlocks(program);

  const hero = blocks.find((b) => b.typeName === 'SummaryHero')?.props ?? {};
  const title = String(hero.title || source.title || '').trim() || 'Untitled';
  const tldr = String(hero.tldr ?? '').trim();

  const points = blocks
    .filter((b) => b.typeName === 'Takeaways')
    .flatMap((b) => list(b.props?.items))
    .filter(isNode)
    .map((x) => {
      const p = x.props ?? {};
      return `- ${String(p.text ?? '')}${p.detail ? ` — ${String(p.detail)}` : ''}`;
    });
  const quotes = blocks.filter((b) => b.typeName === 'SourceQuote');
  const topics = [
    ...new Set(
      blocks
        .filter((b) => b.typeName === 'TagBlock')
        .flatMap((b) => list(b.props?.tags))
        .map(tagSlug),
    ),
  ]
    .filter(Boolean)
    .slice(0, 5);
  const SKIP = new Set(['SummaryHero', 'Takeaways', 'SourceQuote', 'TagBlock', 'FollowUpBlock']);
  // A block that renders without a heading of its own (key figures, steps, a chart…) gets one,
  // or it would read as part of the section before it.
  let lastLabel = '';
  const rest = blocks
    .filter((b) => !SKIP.has(b.typeName ?? ''))
    .map((b) => {
      const md = nodesToMarkdown([b], lng);
      if (!md) return '';
      if (md.startsWith('#')) {
        lastLabel = '';
        return md;
      }
      const label = h(`obsidian.blocks.${blockLabel(b.typeName)}`);
      if (label === lastLabel) return md;
      lastLabel = label;
      return `### ${label}\n\n${md}`;
    })
    .filter(Boolean)
    .join('\n\n');

  const web = webUrl(source.origin);
  const site = web ? new URL(web).hostname.replace(/^www\./, '') : '';
  const captured = isoDate(now);
  const published = publishedDate(source.published);
  const tags = [...new Set(['article', ...settings.tags])];

  const front = [
    '---',
    'type: article',
    `title: ${q(title)}`,
    web && `source: ${q(web)}`,
    site && `site: ${q(site)}`,
    source.author && `author: ${q(source.author.trim())}`,
    published && `published: ${published}`,
    `captured: ${captured}`,
    'via: siftlume',
    `topics: [${topics.map(q).join(', ')}]`,
    `tags: [${tags.map(q).join(', ')}]`,
    '---',
  ].filter(Boolean);

  const section = (heading: string, body: string) => (body.trim() ? `## ${heading}\n\n${body.trim()}` : '');
  const body = [
    // The model's own text outside the summary (an overview or closing line) reads as part of
    // the gist; at the end it ran on from whatever block came last.
    section(h('obsidian.headings.tldr'), [tldr, prose?.trim() ?? ''].filter(Boolean).join('\n\n')),
    section(h('obsidian.headings.keyPoints'), points.join('\n')),
    rest,
    section(h('obsidian.headings.quotes'), nodesToMarkdown(quotes, lng)),
    `## ${h('obsidian.headings.notes')}\n`,
  ].filter(Boolean);

  const name = fileNameFromPattern(settings.fileName, { date: captured, title, site });
  const folder = cleanFolder(settings.folder);
  return {
    path: folder ? `${folder}/${name}` : name,
    fileName: `${name}.md`,
    markdown: `${front.join('\n')}\n\n${body.join('\n\n')}`,
  };
}

// ── Into the vault ───────────────────────────────────────────────────────────────

/**
 * Longest obsidian:// link sent with the note inside it. Windows hands protocol links to the app
 * on a command line limited to about 32,000 characters, and Obsidian's docs give no limit; longer
 * notes go through the clipboard instead.
 */
export const MAX_URI = 8000;

/** obsidian://new for a note, with its content or from the clipboard. Never overwrites a note. */
export function obsidianUri(vault: string, path: string, content: string | { clipboard: true }): string {
  // Obsidian's docs ask for every value to be percent-encoded, spaces as %20 (never "+").
  const params: [string, string][] = [];
  if (vault) params.push(['vault', vault]);
  params.push(['file', path]);
  if (typeof content === 'string') params.push(['content', content]);
  else params.push(['clipboard', 'true']);
  return `obsidian://new?${params.map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&')}`;
}

/** obsidian://open for a note already in the vault (written by lib/vault-folder.ts). */
export function openNoteUri(vault: string, path: string): string {
  return `obsidian://open?vault=${encodeURIComponent(vault)}&file=${encodeURIComponent(path)}`;
}

/** The link to open, and whether the note has to be on the clipboard first. */
export function noteUri(settings: ObsidianSettings, note: Note): { uri: string; viaClipboard: boolean } {
  const vault = settings.vault.trim();
  const direct = obsidianUri(vault, note.path, note.markdown);
  if (direct.length <= MAX_URI) return { uri: direct, viaClipboard: false };
  return { uri: obsidianUri(vault, note.path, { clipboard: true }), viaClipboard: true };
}
