/**
 * Phase 3 · B5 — "save this query as a view".
 *
 * The name is the identity: saving over a name you already used UPDATES that
 * view rather than creating a second one that differs invisibly. The RPC does
 * that atomically (ON CONFLICT on the owner+name unique index), so this modal
 * does not check first — a read-then-write here would be a race, and would
 * surface a unique-violation for a perfectly ordinary action.
 */
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Overlay } from '@/components/ui/standard/Overlay';
import { TextField } from '@/components/ui/standard/Field';
import type { FileViewRow } from '@/types';

interface Props {
  open: boolean;
  /** Pre-filled when the user is re-saving a view they already opened. */
  initialName?: string;
  initialVisibility?: 'private' | 'shared';
  existing: FileViewRow[];
  busy: boolean;
  onCancel: () => void;
  onSave: (name: string, visibility: 'private' | 'shared') => void;
}

export default function SaveViewModal({
  open, initialName, initialVisibility, existing, busy, onCancel, onSave,
}: Props) {
  const { t } = useTranslation();
  const [name, setName] = useState('');
  const [visibility, setVisibility] = useState<'private' | 'shared'>('private');

  useEffect(() => {
    if (!open) return;
    setName(initialName ?? '');
    setVisibility(initialVisibility ?? 'private');
  }, [open, initialName, initialVisibility]);

  const trimmed = name.trim();
  // Case- and whitespace-insensitive, exactly like the unique index, so the
  // warning appears in every case the database would actually overwrite.
  const collides = existing.some((v) => v.name.trim().toLowerCase() === trimmed.toLowerCase());
  const save = () => { if (trimmed && !busy) onSave(trimmed, visibility); };

  return (
    <Overlay
      open={open}
      onClose={onCancel}
      closeBlocked={busy}
      title={t('files.library.save_view_title')}
      primary={{
        label: t('common.save'),
        onClick: save,
        busy,
        disabledReason: trimmed ? undefined : t('files.library.view_name_placeholder'),
      }}
    >
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); save(); }}>
        <TextField
          id="view-name"
          dir="auto"
          maxLength={120}
          placeholder={t('files.library.view_name_placeholder')}
          label={t('files.library.view_name')}
          value={name}
          onChange={(v) => setName(v)}
          hint={collides ? <span className="text-(--standard-earth)">{t('files.library.view_name_collides')}</span> : undefined}
        />

        <fieldset>
          <legend className="mb-1.5 text-xs font-bold text-charcoal/60">
            {t('files.library.view_visibility')}
          </legend>
          <div className="flex items-center gap-2">
            {(['private', 'shared'] as const).map((v) => (
              <button
                key={v}
                type="button"
                onClick={() => setVisibility(v)}
                aria-pressed={visibility === v}
                className={`flex-1 min-h-11 px-3 py-2 rounded-xl border text-xs font-bold transition-colors ${
                  visibility === v
                    ? 'bg-copper/10 border-copper/30 text-copper'
                    : 'bg-white border-sand/40 text-charcoal/70 hover:bg-cream'
                }`}
              >
                {t(`files.library.visibility.${v}`)}
              </button>
            ))}
          </div>
          <p className="mt-1.5 text-[11px] text-charcoal/45">
            {t(`files.library.visibility_hint.${visibility}`)}
          </p>
        </fieldset>
      </form>
    </Overlay>
  );
}
