import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { UI_LANGUAGES } from '@/lib/i18n';
import { cleanFolder, effectiveMethod, type ObsidianMethod, type ObsidianSettings } from '@/lib/obsidian-settings';
import {
  canPickFolder,
  canRead,
  ensureWriteAccess,
  accessOf,
  getVaultFolder,
  isVaultRoot,
  listFolders,
  pickVaultFolder,
} from '@/lib/vault-folder';
import { Select } from './Select';

const METHODS: ObsidianMethod[] = ['folder', 'uri', 'download'];

/** "siftlume, reading" ⇄ ["siftlume", "reading"]: the field keeps what is typed until it loses focus. */
function TagsInput({ id, tags, onChange }: { id: string; tags: string[]; onChange: (tags: string[]) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <input
      id={id}
      className="input"
      spellCheck={false}
      value={draft ?? tags.join(', ')}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => {
        if (draft === null) return;
        // Commas separate tags; spaces inside one become hyphens (tagSlug).
        onChange(draft.split(',').filter((x) => x.trim()));
        setDraft(null);
      }}
    />
  );
}

/** The vault folder picked for "folder" saving, shared by Settings and the result toolbar. */
export function useVaultFolder() {
  const supported = canPickFolder();
  const [handle, setHandleState] = useState<FileSystemDirectoryHandle | null>(null);
  /** Whether Siftlume may write there now: Chrome takes it back once every Siftlume page is closed. */
  const [access, setAccess] = useState<PermissionState | null>(null);
  /** true, false, or null when it cannot be read yet. */
  const [isRoot, setIsRoot] = useState<boolean | null>(null);
  // A load started before a pick must not put the old folder back when it resolves.
  const seq = useRef(0);

  const inspect = useCallback(async (h: FileSystemDirectoryHandle | null, n: number) => {
    if (!h) {
      if (n === seq.current) {
        setAccess(null);
        setIsRoot(null);
      }
      return;
    }
    const a = await accessOf(h);
    const root = a === 'granted' ? await isVaultRoot(h) : null;
    if (n !== seq.current) return;
    setAccess(a);
    setIsRoot(root);
  }, []);

  const setHandle = useCallback(
    (h: FileSystemDirectoryHandle | null) => {
      const n = ++seq.current;
      setHandleState(h);
      void inspect(h, n);
    },
    [inspect],
  );
  const refresh = useCallback(() => {
    if (!supported) return;
    const n = ++seq.current;
    void getVaultFolder().then(
      (h) => {
        if (n !== seq.current) return;
        setHandleState(h);
        void inspect(h, n);
      },
      () => n === seq.current && setHandleState(null),
    );
  }, [supported, inspect]);
  useEffect(refresh, [refresh]);

  /** The stored folder, read now (refresh only updates the state later). */
  const reload = useCallback(async () => {
    if (!supported) return null;
    const h = await getVaultFolder().catch(() => null);
    setHandle(h);
    return h;
  }, [supported, setHandle]);

  /** Asks Chrome for the folder again. Call it straight from a click. */
  const allow = useCallback(async () => {
    if (!handle) return false;
    const ok = await ensureWriteAccess(handle);
    void inspect(handle, seq.current);
    return ok;
  }, [handle, inspect]);

  return { supported, handle, access, isRoot, setHandle, refresh, reload, allow };
}

/**
 * Where a note goes and how: written into the picked vault folder, sent with an obsidian:// link,
 * or downloaded; then the folder inside the vault and (in Settings) file name, heading language
 * and tags. `compact` is the first-run setup in the result toolbar.
 */
export function ObsidianFields({
  value,
  onChange,
  compact = false,
  vault,
}: {
  value: ObsidianSettings;
  onChange: (patch: Partial<ObsidianSettings>) => void;
  compact?: boolean;
  vault: ReturnType<typeof useVaultFolder>;
}) {
  const { t } = useTranslation('settings');
  const [pickError, setPickError] = useState(false);
  /** Asking for the folder was refused, or failed (the error is shown, not swallowed). */
  const [accessDenied, setAccessDenied] = useState(false);
  const allowFolder = () => {
    setAccessDenied(false);
    // Straight from the click: Chrome only asks with its user activation.
    vault.allow().then(
      (ok) => setAccessDenied(!ok),
      (e) => {
        console.error(e);
        setAccessDenied(true);
      },
    );
  };
  /** The vault's folders, offered in the folder field; null until they can be read. */
  const [folders, setFolders] = useState<string[] | null>(null);
  const [needsAccess, setNeedsAccess] = useState(false);
  const handle = vault.handle;
  useEffect(() => {
    setFolders(null);
    setNeedsAccess(false);
    if (!handle || value.method !== 'folder') return;
    let live = true;
    void canRead(handle).then(async (ok) => {
      if (!live) return;
      if (!ok) return setNeedsAccess(true);
      const list = await listFolders(handle).catch(() => null);
      if (live) setFolders(list);
    });
    return () => {
      live = false;
    };
  }, [handle, value.method]);

  /** After a restart Chrome asks again before the folders can be read: only from a click. */
  const showFolders = () => {
    if (!handle) return;
    void ensureWriteAccess(handle).then(async (ok) => {
      if (!ok) return;
      setNeedsAccess(false);
      setFolders(await listFolders(handle).catch(() => null));
    });
  };
  // The setup in the result toolbar and Settings can be on screen at once.
  const uid = useId();
  const ids = {
    vault: `${uid}vault`,
    folder: `${uid}folder`,
    folderList: `${uid}folderList`,
    name: `${uid}name`,
    lang: `${uid}lang`,
    tags: `${uid}tags`,
  };
  const methods = METHODS.filter((m) => m !== 'folder' || vault.supported);
  // A browser without the folder picker (Safari, Firefox) sends a link instead.
  const method = effectiveMethod(value.method, vault.supported);

  const pick = () => {
    setPickError(false);
    // Straight from the click: the picker needs its user activation.
    pickVaultFolder().then(
      (h) => {
        if (!h) return;
        vault.setHandle(h);
        // The link method keeps its own vault name (or ID): the folder's name is read from it.
        onChange({ method: 'folder' });
      },
      (e) => {
        console.error(e);
        setPickError(true);
      },
    );
  };

  return (
    <>
      <div className="field">
        <label>{t('obsidian.method')}</label>
        <div className="segmented segmented--wrap">
          {methods.map((m) => (
            <button
              key={m}
              type="button"
              className={method === m ? 'active' : ''}
              onClick={() => onChange({ method: m })}
            >
              {t(`obsidian.methods.${m}`)}
            </button>
          ))}
        </div>
        <p className="hint">{t(`obsidian.methodHints.${method}`)}</p>
      </div>
      {method === 'folder' && (
        <div className="field">
          <label>{t('obsidian.vaultFolder')}</label>
          <div className="row">
            <span className={`obsidian-folder ${vault.handle ? '' : 'muted'}`}>
              {vault.handle ? vault.handle.name : t('obsidian.noVaultFolder')}
            </span>
            <button type="button" className="btn" onClick={pick}>
              {vault.handle ? t('obsidian.changeVaultFolder') : t('obsidian.pickVaultFolder')}
            </button>
          </div>
          <p className={`hint ${pickError ? 'hint--error' : ''}`} role={pickError ? 'alert' : undefined}>
            {pickError ? t('obsidian.pickFailed') : t('obsidian.vaultFolderHint')}
          </p>
          {vault.handle && vault.access && vault.access !== 'granted' && (
            <div className="obsidian-access" role="status">
              <p className="hint">{t('obsidian.accessNeeded')}</p>
              <button type="button" className="btn btn--sm btn--primary" onClick={allowFolder}>
                {t('obsidian.allowFolder')}
              </button>
            </div>
          )}
          {vault.handle && vault.isRoot === false && (
            <p className="hint hint--error" role="status">
              {t('obsidian.notVaultRoot', { name: vault.handle.name })}
            </p>
          )}
          <label className={`deep-toggle ${value.openAfterSave ? 'is-on' : ''}`}>
            <input
              type="checkbox"
              checked={value.openAfterSave}
              onChange={(e) => onChange({ openAfterSave: e.target.checked })}
            />
            <span className="deep-toggle__text">
              <strong>{t('obsidian.openAfterSave')}</strong>
              <span>{t('obsidian.openAfterSaveHint')}</span>
            </span>
          </label>
          {!compact && (
            <label className={`deep-toggle ${value.autoSave ? 'is-on' : ''}`}>
              <input
                type="checkbox"
                checked={value.autoSave}
                onChange={(e) => {
                  const on = e.target.checked;
                  // Turning it on is a click: Chrome can ask for the folder now, not after a summary.
                  if (on && vault.handle && vault.access !== 'granted') allowFolder();
                  onChange({ autoSave: on });
                }}
              />
              <span className="deep-toggle__text">
                <strong>{t('obsidian.autoSave')}</strong>
                <span>{t('obsidian.autoSaveHint')}</span>
              </span>
            </label>
          )}
          {accessDenied && (
            <p className="hint hint--error" role="alert">
              {t('obsidian.accessRefused')}
            </p>
          )}
        </div>
      )}
      {method === 'uri' && (
        <div className="field">
          <label htmlFor={ids.vault}>{t('obsidian.vault')}</label>
          <input
            id={ids.vault}
            className="input"
            spellCheck={false}
            autoComplete="off"
            placeholder={t('obsidian.vaultPlaceholder')}
            value={value.vault}
            onChange={(e) => onChange({ vault: e.target.value })}
          />
          <p className="hint">{t('obsidian.vaultHint')}</p>
        </div>
      )}
      {method !== 'download' && (
        <div className="field">
          <label htmlFor={ids.folder}>{t('obsidian.folder')}</label>
          <input
            id={ids.folder}
            className="input"
            spellCheck={false}
            autoComplete="off"
            placeholder="Siftlume"
            list={method === 'folder' && folders ? ids.folderList : undefined}
            value={value.folder}
            onChange={(e) => onChange({ folder: e.target.value })}
            onBlur={(e) => onChange({ folder: cleanFolder(e.target.value) })}
          />
          {method === 'folder' && folders && (
            <datalist id={ids.folderList}>
              {folders.map((f) => (
                <option key={f} value={f} />
              ))}
            </datalist>
          )}
          <p className="hint">
            {method === 'folder' && folders ? t('obsidian.folderPickHint') : t('obsidian.folderHint')}
          </p>
          {method === 'folder' && needsAccess && (
            <button type="button" className="btn btn--sm" onClick={showFolders}>
              {t('obsidian.showFolders')}
            </button>
          )}
        </div>
      )}
      {!compact && (
        <>
          <div className="field">
            <label htmlFor={ids.name}>{t('obsidian.fileName')}</label>
            <input
              id={ids.name}
              className="input"
              spellCheck={false}
              autoComplete="off"
              value={value.fileName}
              onChange={(e) => onChange({ fileName: e.target.value })}
            />
            <p className="hint">
              {t('obsidian.fileNameHint', { date: '{{date}}', title: '{{title}}', site: '{{site}}' })}
            </p>
          </div>
          <div className="field">
            <label htmlFor={ids.lang}>{t('obsidian.headingLanguage')}</label>
            <Select
              id={ids.lang}
              value={value.headingLanguage}
              onChange={(v) => onChange({ headingLanguage: v as ObsidianSettings['headingLanguage'] })}
              options={[
                { value: 'auto', label: t('obsidian.headingAuto') },
                ...UI_LANGUAGES.map((l) => ({ value: l.code, label: l.name })),
              ]}
            />
          </div>
          <div className="field">
            <label htmlFor={ids.tags}>{t('obsidian.tags')}</label>
            <TagsInput id={ids.tags} tags={value.tags} onChange={(tags) => onChange({ tags })} />
            <p className="hint">{t('obsidian.tagsHint')}</p>
          </div>
        </>
      )}
    </>
  );
}

/** Settings → Obsidian. */
export function ObsidianPanel({
  value,
  onChange,
}: {
  value: ObsidianSettings;
  onChange: (patch: Partial<ObsidianSettings>) => void;
}) {
  const { t } = useTranslation('settings');
  const how = t('obsidian.how', { returnObjects: true }) as string[];
  const vault = useVaultFolder();
  return (
    <>
      <section className="panel">
        <h2>{t('obsidian.heading')}</h2>
        <p className="hint">{t('obsidian.intro')}</p>
        <ObsidianFields value={value} vault={vault} onChange={(patch) => onChange({ ...patch, configured: true })} />
      </section>
      <section className="panel">
        <h2>{t('obsidian.howHeading')}</h2>
        <ul className="key-guide__steps">
          {how.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      </section>
    </>
  );
}
