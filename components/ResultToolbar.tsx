import { useEffect, useState } from 'react';
import * as Popover from '@radix-ui/react-popover';
import { useTranslation } from 'react-i18next';
import {
  ArrowDown01Icon,
  Copy01Icon,
  Download04Icon,
  FileViewIcon,
  HighlighterIcon,
  PrinterIcon,
  StopIcon,
  TextIcon,
  VolumeHighIcon,
} from '@hugeicons/core-free-icons';
import type { Session } from '@/lib/history';
import { OUTPUT_LANGUAGES, speechTagFor } from '@/lib/languages';
import { markdownToSpeech, programToMarkdown } from '@/lib/markdown';
import { summaryHtml } from '@/lib/export-html';
import i18n from '@/lib/i18n';
import { rememberLastUsed, saveObsidian, type Settings, type SummaryLength } from '@/lib/settings';
import { buildNote, noteUri, openNoteUri } from '@/lib/obsidian';
import { ensureWriteAccess, isVaultRoot } from '@/lib/vault-folder';
import { saveToVault } from '@/lib/obsidian-save';
import { effectiveMethod, normalizeObsidian, type ObsidianSettings } from '@/lib/obsidian-settings';
import { ObsidianFields, useVaultFolder } from './ObsidianPanel';
import { Icon } from './Icon';
import { Select } from './Select';
import { AUTO, resolveMode } from '@/lib/modes';
import { modeOptions } from './ModePicker';
import type { SessionController } from './useSession';
import { usePortalContainer } from './portal';
import { ShareImage } from './ShareImage';

const LENGTHS: SummaryLength[] = ['short', 'medium', 'detailed', 'full'];
/** Average adult reading speed, words per minute. */
const WPM = 230;

/** Reading time of the original, in minutes (0 when too short to matter). */
export function readingMinutes(text: string) {
  const words = text.trim() ? text.trim().split(/\s+/).length : 0;
  return { words, minutes: Math.round(words / WPM) };
}

const fileName = (title: string, ext: 'md' | 'html' | 'png') =>
  `${
    title
      .normalize('NFKD')
      .replace(/[^\w\s-]/g, '')
      .trim()
      .replace(/\s+/g, '-')
      .toLowerCase()
      .slice(0, 60) || 'summary'
  }.${ext}`;

/**
 * Result screen tools: re-summarize at another length or in another language (this session only),
 * copy or download as Markdown, share as an image, read aloud, print or save as PDF, and show the extracted source.
 */
export function ResultToolbar({
  ctrl,
  session,
  settings,
  program,
  note,
  notify,
  sourceOpen,
  onToggleSource,
  asText,
  onToggleText,
  onPrint,
  marked = false,
  onMark,
}: {
  ctrl: SessionController;
  session: Session;
  settings: Settings;
  program: string;
  /** Text the model wrote outside the program (lib/history.ts StoredContext.note): exported too. */
  note?: string;
  notify: (msg: string) => void;
  sourceOpen: boolean;
  onToggleSource: () => void;
  /** The answer is shown as plain text (charts as tables) instead of components. */
  asText: boolean;
  onToggleText: () => void;
  /** Replaces window.print() where it does nothing (Chrome ignores it in the side panel). */
  onPrint?: () => void;
  /** The summary's passages are highlighted in the page (or the source text). */
  marked?: boolean;
  /** Highlight them all, or clear them; absent when there is nothing to highlight (or a video). */
  onMark?: () => void;
}) {
  const { t } = useTranslation(['session', 'settings', 'common']);
  const [speaking, setSpeaking] = useState(false);
  const busy = ctrl.phase !== 'idle';
  // A custom mode deleted since shows as the summary it falls back to.
  const chosen = session.options?.mode ?? settings.mode;
  const mode = chosen === AUTO || resolveMode(chosen, settings.customModes).custom ? chosen : resolveMode(chosen).base;
  const length = session.options?.length ?? settings.length;
  const language = session.options?.language ?? settings.language;

  // Stop reading when the summary changes or the view goes away.
  useEffect(() => {
    return () => speechSynthesis.cancel();
  }, [session.id]);

  const markdown = () => [programToMarkdown(program, session.source), note?.trim()].filter(Boolean).join('\n\n');

  const copy = async () => {
    await navigator.clipboard.writeText(markdown());
    notify(t('toolbar.copied'));
  };

  const [saveOpen, setSaveOpen] = useState(false);
  /** First Save to Obsidian: the setup (vault, folder) shown in the menu before sending. */
  const [obsidianDraft, setObsidianDraft] = useState<ObsidianSettings | null>(null);
  /** Loaded before the click: asking for write access needs the click's user activation. */
  const vault = useVaultFolder();
  const container = usePortalContainer();

  const save = (blob: Blob, name: string) => {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  /** Opens an obsidian:// link; Chrome hands it to the app (asking once). */
  const openLink = (uri: string) => {
    const a = document.createElement('a');
    a.href = uri;
    a.click();
  };

  /**
   * The note is written into the picked vault folder, or goes to Obsidian through an obsidian://
   * link (a note too long for a link is put on the clipboard first and the link says so), or is
   * downloaded. Whatever fails, the note is downloaded rather than lost.
   */
  const sendToObsidian = async (o: ObsidianSettings) => {
    setSaveOpen(false);
    setObsidianDraft(null);
    let obsidianNote: ReturnType<typeof buildNote>;
    try {
      obsidianNote = buildNote({ program, prose: note, source: session.source, settings: o, outputLanguage: language });
    } catch (e) {
      console.error(e);
      return notify(t('obsidian.buildFailed'));
    }
    const download = () =>
      save(new Blob([obsidianNote.markdown], { type: 'text/markdown;charset=utf-8' }), obsidianNote.fileName);
    const method = effectiveMethod(o.method, vault.supported);
    if (method === 'download') {
      download();
      return notify(t('obsidian.downloaded'));
    }
    if (method === 'folder') {
      const handle = vault.handle;
      if (!handle) {
        // Picked in another browser profile, or forgotten: choose it again.
        setObsidianDraft({ ...o, method: 'folder' });
        return setSaveOpen(true);
      }
      try {
        // First await of the click: the permission prompt needs its user activation.
        if (!(await ensureWriteAccess(handle))) {
          download();
          return notify(t('obsidian.folderDenied'));
        }
        // The session's own note is updated (or kept when nothing changed); one edited in
        // Obsidian since is left alone and this click writes a new one.
        const { path, status } = await saveToVault(handle, session.id, obsidianNote, 'new');
        // Obsidian knows the vault by its root folder's name: a subfolder would not open.
        if (o.openAfterSave && (await isVaultRoot(handle))) openLink(openNoteUri(handle.name, path));
        const where = `${handle.name}/${path}.md`;
        return notify(
          status === 'updated'
            ? t('obsidian.autoUpdated', { path: where })
            : status === 'unchanged'
              ? t('obsidian.alreadySaved', { path: where })
              : t('obsidian.savedToFolder', { path: where }),
        );
      } catch (e) {
        console.error(e);
        const gone = ['NotFoundError', 'InvalidStateError'].includes((e as DOMException).name);
        if (gone) {
          // The folder was moved or deleted: choose it again; this note is downloaded meanwhile.
          download();
          notify(t('obsidian.folderGone'));
          setObsidianDraft({ ...o, method: 'folder' });
          return setSaveOpen(true);
        }
        download();
        return notify(t('obsidian.folderFailed'));
      }
    }
    const { uri, viaClipboard } = noteUri(o, obsidianNote);
    try {
      if (viaClipboard) await navigator.clipboard.writeText(obsidianNote.markdown);
    } catch (e) {
      // No clipboard (denied, or the panel lost focus): the note is not lost, it is downloaded.
      console.error(e);
      download();
      return notify(t('obsidian.clipboardFailed'));
    }
    openLink(uri);
    notify(viaClipboard ? t('obsidian.sentClipboard') : t('obsidian.sent'));
  };

  /** Where the next note goes, for the menu. */
  const menuHint = () => {
    const o = settings.obsidian;
    const method = effectiveMethod(o.method, vault.supported);
    if (method === 'download') return t('obsidian.menuDownload');
    if (method === 'folder' && !vault.handle) return t('obsidian.menuPickFolder');
    const where = method === 'folder' ? vault.handle!.name : o.vault || t('obsidian.openVault');
    return t('obsidian.menuTarget', { target: [where, o.folder].filter(Boolean).join(' / ') });
  };

  const startObsidian = () => {
    if (settings.obsidian.configured) return void sendToObsidian(settings.obsidian);
    // First time on Chromium: writing into the vault folder is the suggested way.
    setObsidianDraft({
      ...settings.obsidian,
      method: vault.supported ? 'folder' : settings.obsidian.method,
      configured: true,
    });
  };

  const download = (format: 'md' | 'html') => {
    setSaveOpen(false);
    const name = fileName(session.source.title, format);
    if (format === 'md') return save(new Blob([markdown()], { type: 'text/markdown;charset=utf-8' }), name);
    // HTML: the summary as it looks now, with the page's styles.
    const el = document.querySelector<HTMLElement>('.session .summary');
    if (!el) return;
    const html = summaryHtml(el, {
      title: session.source.title,
      origin: session.source.origin,
      sourceLabel: t('export.source'),
      lang: i18n.language,
      generator: t('toolbar.madeWith'),
    });
    save(new Blob([html], { type: 'text/html;charset=utf-8' }), name);
  };

  const listen = () => {
    if (speaking) {
      speechSynthesis.cancel();
      setSpeaking(false);
      return;
    }
    const utterance = new SpeechSynthesisUtterance(markdownToSpeech(markdown()));
    const tag = speechTagFor(language);
    if (tag) utterance.lang = tag;
    utterance.onend = utterance.onerror = () => setSpeaking(false);
    speechSynthesis.cancel();
    speechSynthesis.speak(utterance);
    setSpeaking(true);
  };

  return (
    <div className="result-toolbar" role="toolbar" aria-label={t('toolbar.label')}>
      <div className="result-toolbar__mode">
        <Select
          value={mode}
          disabled={busy}
          aria-label={t('common:modeLabel')}
          onChange={(value) => value !== mode && ctrl.resummarize({ mode: value as typeof mode })}
          options={modeOptions(settings.customModes, session.source)}
        />
      </div>
      <div className="segmented segmented--sm" role="group" aria-label={t('settings:summary.length')}>
        {LENGTHS.map((l) => (
          <button
            key={l}
            className={length === l ? 'active' : ''}
            disabled={busy}
            title={t(`settings:summary.lengthHints.${l}`)}
            onClick={() => {
              if (l === length) return;
              ctrl.resummarize({ length: l });
              // Also the length of new summaries, as on the start screen.
              void rememberLastUsed({ length: l });
            }}
          >
            {t(`settings:summary.lengths.${l}`)}
          </button>
        ))}
      </div>

      <div className="result-toolbar__lang">
        <Select
          value={language}
          disabled={busy}
          aria-label={t('settings:summary.outputLanguage')}
          onChange={(value) => {
            if (value === language) return;
            ctrl.resummarize({ language: value });
            // Also the default for new summaries (Settings → Summary shows it too).
            void rememberLastUsed({ language: value }).then((changed) => changed && notify(t('toast.languageDefault')));
          }}
          options={[
            { value: 'auto', label: t('settings:summary.sameAsSource') },
            ...OUTPUT_LANGUAGES.map((l) => ({ value: l.name, label: l.label })),
          ]}
        />
      </div>

      <button
        className={`tool-btn ${asText ? 'tool-btn--on' : ''}`}
        disabled={!program}
        onClick={onToggleText}
        aria-pressed={asText}
        title={t('toolbar.asTextTitle')}
      >
        <Icon icon={TextIcon} size={16} />
        <span>{t('toolbar.asText')}</span>
      </button>

      <div className="result-toolbar__actions">
        {onMark && (
          <button
            className={`tool-btn ${marked ? 'tool-btn--on' : ''}`}
            disabled={!program || busy}
            onClick={onMark}
            aria-pressed={marked}
            title={marked ? t('toolbar.unmarkTitle') : t('toolbar.markTitle')}
          >
            <Icon icon={HighlighterIcon} size={16} />
            <span>{t('toolbar.mark')}</span>
          </button>
        )}
        <button className="tool-btn" disabled={!program} onClick={() => void copy()} title={t('toolbar.copy')}>
          <Icon icon={Copy01Icon} size={16} />
          <span>{t('toolbar.copyShort')}</span>
        </button>
        <Popover.Root
          open={saveOpen}
          onOpenChange={(open) => {
            setSaveOpen(open);
            if (open) vault.refresh();
            else setObsidianDraft(null);
          }}
        >
          <Popover.Trigger className="tool-btn" disabled={!program} title={t('toolbar.download')}>
            <Icon icon={Download04Icon} size={16} />
            <span>{t('toolbar.downloadShort')}</span>
            <Icon icon={ArrowDown01Icon} size={12} />
          </Popover.Trigger>
          <Popover.Portal container={container}>
            <Popover.Content className="ui-menu" align="end" sideOffset={6} collisionPadding={8}>
              {obsidianDraft ? (
                <form
                  className="obsidian-setup"
                  onSubmit={(e) => {
                    e.preventDefault();
                    const o = normalizeObsidian(obsidianDraft);
                    void saveObsidian(o);
                    void sendToObsidian(o);
                  }}
                >
                  <p className="obsidian-setup__title">{t('obsidian.setupTitle')}</p>
                  <ObsidianFields
                    compact
                    vault={vault}
                    value={obsidianDraft}
                    onChange={(patch) => setObsidianDraft({ ...obsidianDraft, ...patch })}
                  />
                  <p className="hint">{t('obsidian.setupMore')}</p>
                  <div className="row">
                    <button type="button" className="btn" onClick={() => setObsidianDraft(null)}>
                      {t('obsidian.cancel')}
                    </button>
                    <button
                      type="submit"
                      className="btn btn--primary"
                      disabled={obsidianDraft.method === 'folder' && vault.supported && !vault.handle}
                    >
                      {t('obsidian.saveAndSend')}
                    </button>
                  </div>
                </form>
              ) : (
                <div className="ui-menu__viewport" role="menu">
                  {(['html', 'md'] as const).map((format) => (
                    <button
                      key={format}
                      type="button"
                      role="menuitem"
                      className="ui-menu__item"
                      onClick={() => download(format)}
                    >
                      <span className="ui-menu__label">{t(`toolbar.formats.${format}.title`)}</span>
                      <span className="ui-menu__hint">{t(`toolbar.formats.${format}.desc`)}</span>
                    </button>
                  ))}
                  <button type="button" role="menuitem" className="ui-menu__item" onClick={startObsidian}>
                    <span className="ui-menu__label">{t('obsidian.menuTitle')}</span>
                    <span className="ui-menu__hint">
                      {!settings.obsidian.configured ? t('obsidian.menuDesc') : menuHint()}
                    </span>
                  </button>
                </div>
              )}
            </Popover.Content>
          </Popover.Portal>
        </Popover.Root>
        <ShareImage
          session={session}
          program={program}
          appearance={settings.appearance}
          disabled={!program || busy}
          notify={notify}
          fileName={fileName(session.source.title, 'png')}
        />
        <button
          className={`tool-btn ${speaking ? 'tool-btn--on' : ''}`}
          disabled={!program}
          onClick={listen}
          title={speaking ? t('toolbar.stopListening') : t('toolbar.listen')}
          aria-pressed={speaking}
        >
          <Icon icon={speaking ? StopIcon : VolumeHighIcon} size={16} />
          <span>{speaking ? t('toolbar.stopShort') : t('toolbar.listenShort')}</span>
        </button>
        <button
          className="tool-btn"
          disabled={!program}
          onClick={onPrint ?? (() => window.print())}
          title={t('toolbar.print')}
        >
          <Icon icon={PrinterIcon} size={16} />
        </button>
        <button
          className={`tool-btn ${sourceOpen ? 'tool-btn--on' : ''}`}
          onClick={onToggleSource}
          aria-pressed={sourceOpen}
          title={t('toolbar.source')}
        >
          <Icon icon={FileViewIcon} size={16} />
        </button>
      </div>
    </div>
  );
}
