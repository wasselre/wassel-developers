import { useEffect, useState } from 'react';
import { Overlay } from '@/components/ui/standard/Overlay';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { ChoiceButtons } from '@/components/ui/standard/ChoiceButtons';
import { TextField } from '@/components/ui/standard/Field';
import { useTranslation } from 'react-i18next';
import type { PageSettings, PageSize, PageOrientationSetting, PageMargin } from '@/lib/documents/pageSettings';

interface Props {
  open: boolean;
  value: PageSettings;
  onClose: () => void;
  /** Persist + apply. Resolves when saved (modal shows busy meanwhile). */
  onSave: (next: PageSettings) => Promise<void>;
}

/** Page setup — size, orientation, margins, header/footer, page numbers. */
export default function PageSettingsModal({ open, value, onClose, onSave }: Props) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState<PageSettings>(value);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<{ message: string; attempt: number } | null>(null);

  // Re-seed the draft each open so a cancelled edit never sticks around.
  useEffect(() => {
    if (open) setDraft(value);
  }, [open, value]);

  if (!open) return null;

  const set = <K extends keyof PageSettings>(key: K, v: PageSettings[K]) =>
    setDraft((d) => ({ ...d, [key]: v }));

  const save = async () => {
    setBusy(true);
    try {
      await onSave(draft);
      setFailure(null);
      onClose();
    } catch (err) {
      // A refused save keeps the dialog and every choice, with the reason and a retry.
      setFailure((current) => ({ message: err instanceof Error ? err.message : String(err), attempt: (current?.attempt ?? 0) + 1 }));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Overlay
      open={open}
      onClose={onClose}
      closeBlocked={busy}
      title={t('doc.page.title')}
      primary={{ label: t('common.save'), onClick: () => void save(), busy }}
      secondary={{ label: t('common.cancel'), onClick: onClose }}
    >
      {failure && (
        <FailureBanner message={failure.message} attempt={failure.attempt} onRetry={save} onClose={() => setFailure(null)} />
      )}
        <div className="space-y-4">
          <Segmented<PageSize>
            label={t('doc.page.size')}
            value={draft.page_size}
            options={[
              { id: 'a4', label: 'A4' },
              { id: 'letter', label: 'Letter' },
              { id: 'legal', label: 'Legal' },
            ]}
            onChange={(v) => set('page_size', v)}
          />
          <Segmented<PageOrientationSetting>
            label={t('doc.page.orientation')}
            value={draft.orientation}
            options={[
              { id: 'portrait', label: t('doc.page.portrait') },
              { id: 'landscape', label: t('doc.page.landscape') },
            ]}
            onChange={(v) => set('orientation', v)}
          />
          <Segmented<PageMargin>
            label={t('doc.page.margins')}
            value={draft.margin}
            options={[
              { id: 'narrow', label: t('doc.page.margin_narrow') },
              { id: 'normal', label: t('doc.page.margin_normal') },
              { id: 'wide', label: t('doc.page.margin_wide') },
            ]}
            onChange={(v) => set('margin', v)}
          />

          <TextField
            label={t('doc.page.header')}
            value={draft.header_text}
            onChange={(v) => set('header_text', v)}
            placeholder={t('doc.page.header_placeholder')}
            dir="auto"
          />
          <TextField
            label={t('doc.page.footer')}
            value={draft.footer_text}
            onChange={(v) => set('footer_text', v)}
            placeholder={t('doc.page.footer_placeholder')}
            dir="auto"
          />

          <Toggle
            label={t('doc.page.page_numbers')}
            hint={t('doc.page.page_numbers_hint')}
            checked={draft.show_page_numbers}
            onChange={(v) => set('show_page_numbers', v)}
          />
          <Toggle
            label={t('doc.page.different_first')}
            hint={t('doc.page.different_first_hint')}
            checked={draft.different_first_page}
            onChange={(v) => set('different_first_page', v)}
          />
        </div>

      </Overlay>
  );
}

function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: Array<{ id: T; label: string }>;
  onChange: (v: T) => void;
}) {
  // Three or fewer fixed choices stay visible as the standard choice buttons (SPEC P4.1), under a visible label.
  return (
    <div className="space-y-1.5">
      <span className="block text-sm font-bold text-charcoal" aria-hidden="true">{label}</span>
      <ChoiceButtons label={label} value={value} options={options.map((o) => ({ value: o.id, label: o.label }))} onChange={(v) => onChange(v as T)} />
    </div>
  );
}

function Toggle({
  label,
  hint,
  checked,
  onChange,
}: {
  label: string;
  hint: string;
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className="w-full min-h-(--standard-tap-phone) md:min-h-(--standard-tap-computer) flex items-center gap-3 text-start rounded-lg focus-visible:outline-2 focus-visible:outline-(--standard-copper)"
    >
      <span
        className={`w-10 h-6 rounded-full p-0.5 transition-colors shrink-0 ${checked ? 'bg-(--standard-copper)' : 'bg-(--standard-cream)'}`}
      >
        <span
          className={`block w-5 h-5 rounded-full bg-white shadow transition-transform ${
            checked ? 'translate-x-4 rtl:-translate-x-4' : ''
          }`}
        />
      </span>
      <span className="min-w-0">
        <span className="block text-sm font-bold text-charcoal">{label}</span>
        <span className="block text-xs text-(--standard-earth)">{hint}</span>
      </span>
    </button>
  );
}
