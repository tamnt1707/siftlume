import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { effectiveMethod } from '@/lib/obsidian-settings';
import { noteForSession, saveToVault } from '@/lib/obsidian-save';
import { readStored } from '@/lib/history';
import { canRead, ensureWriteAccess } from '@/lib/vault-folder';
import type { Settings } from '@/lib/settings';
import { useVaultFolder } from './ObsidianPanel';
import type { SessionController } from './useSession';

/**
 * Settings → Obsidian → Save every summary: each summary a run writes here (new, re-run or
 * refined: ctrl.revision) is saved into the vault folder; lib/obsidian-save.ts updates the
 * session's own note unless it was edited in Obsidian. Questions, stops, errors and summaries
 * reopened from history save nothing. Used at the app's top level, so a run that finishes while
 * History or Settings is open is saved too.
 */
export function useObsidianAutoSave(ctrl: SessionController, settings: Settings, notify: (msg: string) => void) {
  const { t } = useTranslation('session');
  const vault = useVaultFolder();
  const seen = useRef(ctrl.revision);
  /**
   * The session whose summary waits for the folder permission. Chrome keeps it only while a
   * Siftlume page stays open and asks again only from a click, so the app shows a bar with a
   * button (allowAndSave) instead of saving silently.
   */
  const [waiting, setWaiting] = useState<string | null>(null);

  const saveNow = useCallback(
    async (handle: FileSystemDirectoryHandle) => {
      const session = ctrl.session;
      if (!session || !readStored(session.summary).content) return;
      try {
        const res = await saveToVault(handle, session.id, noteForSession(session, settings));
        const path = `${handle.name}/${res.path}.md`;
        if (res.status === 'created') notify(t('obsidian.savedToFolder', { path }));
        else if (res.status === 'updated') notify(t('obsidian.autoUpdated', { path }));
        else if (res.status === 'edited') notify(t('obsidian.autoEdited', { path }));
      } catch (e) {
        console.error(e);
        notify(t('obsidian.autoFailed'));
      }
    },
    [ctrl.session, settings, notify, t],
  );

  // A different summary on screen: the bar was about the previous one.
  useEffect(() => {
    if (waiting && waiting !== ctrl.session?.id) setWaiting(null);
  }, [ctrl.session?.id, waiting]);

  useEffect(() => {
    if (ctrl.revision === seen.current) return;
    seen.current = ctrl.revision;
    const o = settings.obsidian;
    const session = ctrl.session;
    if (!o.autoSave || effectiveMethod(o.method, vault.supported) !== 'folder' || !session) return;
    if (!readStored(session.summary).content) return;

    void (async () => {
      // The folder may have been chosen in another tab since this page loaded.
      const handle = vault.handle ?? (await vault.reload());
      if (!handle) return;
      if (!(await canRead(handle))) return setWaiting(session.id);
      setWaiting(null);
      await saveNow(handle);
    })();
  }, [ctrl.revision, ctrl.session, settings, vault, saveNow]);

  /** From the bar's button: the click lets Chrome ask for the folder, then the summary is saved. */
  const allowAndSave = () => {
    const handle = vault.handle;
    if (!handle) return;
    // First await of the click: the permission prompt needs its user activation.
    void ensureWriteAccess(handle).then(
      async (ok) => {
        if (!ok) return notify(t('obsidian.folderDenied'));
        setWaiting(null);
        await saveNow(handle);
      },
      () => notify(t('obsidian.autoFailed')),
    );
  };

  return { waiting: waiting !== null && waiting === ctrl.session?.id, allowAndSave, dismiss: () => setWaiting(null) };
}
