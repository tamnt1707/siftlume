import { matchLanguage, type UiLanguage } from './i18n';

/**
 * Settings → Obsidian: where Save to Obsidian puts a note. Kept apart from lib/obsidian.ts, which
 * renders the note, so lib/settings.ts (also loaded by the background) stays light.
 */

/**
 * - "folder":   written straight into the vault folder the reader picked (lib/vault-folder.ts)
 * - "uri":      handed to the Obsidian app with an obsidian://new link
 * - "download": a .md file in the Downloads folder
 */
export type ObsidianMethod = 'folder' | 'uri' | 'download';

export interface ObsidianSettings {
  /** Vault name or ID. Empty: Obsidian picks the vault it has open. */
  vault: string;
  /** Folder inside the vault, relative. Empty: the vault's root. */
  folder: string;
  /** File name pattern with {{date}}, {{title}} and {{site}}. */
  fileName: string;
  /** Section headings: "auto" (the summary's language when it is a UI language) or a UI language. */
  headingLanguage: 'auto' | UiLanguage;
  /** Tags added after "article". */
  tags: string[];
  method: ObsidianMethod;
  /** "folder": open the note in Obsidian once written. */
  openAfterSave: boolean;
  /** "folder": save every summary as it finishes, and update its note when it changes. */
  autoSave: boolean;
  /** Set once the reader has seen the setup popover, so it is not shown again. */
  configured: boolean;
}

export const DEFAULT_OBSIDIAN: ObsidianSettings = {
  vault: '',
  folder: 'Siftlume',
  fileName: '{{date}} {{title}}',
  headingLanguage: 'auto',
  tags: ['siftlume'],
  method: 'uri',
  openAfterSave: true,
  autoSave: false,
  configured: false,
};

/** The method actually used: a browser without the folder picker (Safari, Firefox) sends a link. */
export const effectiveMethod = (method: ObsidianMethod, canPickFolder: boolean): ObsidianMethod =>
  method === 'folder' && !canPickFolder ? 'uri' : method;

export function normalizeObsidian(raw: Partial<ObsidianSettings> | null | undefined): ObsidianSettings {
  const o = { ...DEFAULT_OBSIDIAN, ...raw };
  return {
    vault: String(o.vault ?? '').trim(),
    folder: cleanFolder(String(o.folder ?? '')),
    fileName: String(o.fileName ?? '').trim() || DEFAULT_OBSIDIAN.fileName,
    headingLanguage: o.headingLanguage === 'auto' ? 'auto' : (matchLanguage(o.headingLanguage) ?? 'auto'),
    tags: Array.isArray(o.tags) ? [...new Set(o.tags.map(tagSlug).filter(Boolean))] : DEFAULT_OBSIDIAN.tags,
    method: o.method === 'download' || o.method === 'folder' ? o.method : 'uri',
    openAfterSave: o.openAfterSave !== false,
    autoSave: o.autoSave === true,
    configured: Boolean(o.configured),
  };
}

/** Characters Obsidian or Windows refuse in a file name, and control characters. */
const FORBIDDEN = /[\\/:*?"<>|#^[\]\u0000-\u001f\u007f]/g;
const WINDOWS_RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i;
export const MAX_NAME = 100;

/** A file name Obsidian, macOS and Windows all accept, without the extension. */
export function sanitizeFileName(name: string, max = MAX_NAME): string {
  let s = name.replace(FORBIDDEN, ' ').replace(/\s+/g, ' ').trim();
  // Cut on a code point boundary, never in the middle of an emoji or a surrogate pair.
  const chars = [...s];
  if (chars.length > max) s = chars.slice(0, max).join('');
  s = s.replace(/[.\s]+$/, '').replace(/^[.\s]+/, '');
  if (WINDOWS_RESERVED.test(s)) s = `_${s}`;
  return s || 'Untitled';
}

/** A relative folder inside the vault: no leading slash, no "..", each part sanitized. */
export function cleanFolder(folder: string): string {
  return folder
    .split(/[\\/]+/)
    .map((p) => p.trim())
    .filter((p) => p && p !== '.' && p !== '..')
    .map((p) => sanitizeFileName(p, MAX_NAME))
    .join('/');
}

/** A tag or topic Obsidian accepts: lowercase words joined by "-" (letters of any script kept). */
export function tagSlug(tag: unknown): string {
  return (
    String(tag ?? '')
      .toLowerCase()
      .replace(/^#+/, '')
      .replace(/[^\p{L}\p{N}/_-]+/gu, '-')
      .replace(/-{2,}/g, '-')
      .replace(/^[-/]+|[-/]+$/g, '')
      // Obsidian needs a non-digit in a tag: "2024" alone is not one.
      .replace(/^\d+$/, '')
  );
}
