import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { UI_LANGUAGES } from '@/lib/i18n';
import { cleanFolder, type ObsidianMethod, type ObsidianSettings } from '@/lib/obsidian-settings';
import { Select } from './Select';

const METHODS: ObsidianMethod[] = ['uri', 'download'];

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

/**
 * Where a note goes: vault and folder, plus (in Settings) file name, heading language, tags and
 * how it is saved. `compact` is the first-run setup in the result toolbar: vault and folder only.
 */
export function ObsidianFields({
  value,
  onChange,
  compact = false,
}: {
  value: ObsidianSettings;
  onChange: (patch: Partial<ObsidianSettings>) => void;
  compact?: boolean;
}) {
  const { t } = useTranslation('settings');
  // The setup in the result toolbar and Settings can be on screen at once.
  const uid = useId();
  const ids = {
    vault: `${uid}vault`,
    folder: `${uid}folder`,
    name: `${uid}name`,
    lang: `${uid}lang`,
    tags: `${uid}tags`,
  };
  return (
    <>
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
      <div className="field">
        <label htmlFor={ids.folder}>{t('obsidian.folder')}</label>
        <input
          id={ids.folder}
          className="input"
          spellCheck={false}
          autoComplete="off"
          placeholder="Siftlume"
          value={value.folder}
          onChange={(e) => onChange({ folder: e.target.value })}
          onBlur={(e) => onChange({ folder: cleanFolder(e.target.value) })}
        />
        <p className="hint">{t('obsidian.folderHint')}</p>
      </div>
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
      <div className="field">
        <label>{t('obsidian.method')}</label>
        <div className="segmented">
          {METHODS.map((m) => (
            <button
              key={m}
              type="button"
              className={value.method === m ? 'active' : ''}
              onClick={() => onChange({ method: m })}
            >
              {t(`obsidian.methods.${m}`)}
            </button>
          ))}
        </div>
        <p className="hint">{t(`obsidian.methodHints.${value.method}`)}</p>
      </div>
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
  return (
    <>
      <section className="panel">
        <h2>{t('obsidian.heading')}</h2>
        <p className="hint">{t('obsidian.intro')}</p>
        <ObsidianFields value={value} onChange={(patch) => onChange({ ...patch, configured: true })} />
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
