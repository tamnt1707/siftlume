import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { effectiveMethod } from '@/lib/obsidian-settings';
import { noteForSession, saveToVault } from '@/lib/obsidian-save';
import { readStored } from '@/lib/history';
import { canRead } from '@/lib/vault-folder';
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
  /** After a restart, say once that access is needed, not after every summary. */
  const askedForAccess = useRef(false);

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
      // After a browser restart Chrome asks again, and only from a click: the Download menu's
      // Obsidian item asks and saves this summary.
      if (!(await canRead(handle))) {
        if (!askedForAccess.current) notify(t('obsidian.autoNeedsAccess'));
        askedForAccess.current = true;
        return;
      }
      askedForAccess.current = false;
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
    })();
  }, [ctrl.revision, ctrl.session, settings, vault, notify, t]);
}
