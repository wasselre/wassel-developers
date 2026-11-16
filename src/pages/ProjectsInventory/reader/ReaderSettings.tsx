import { useEffect, useState } from 'react';
import { Overlay } from '@/components/ui/standard/Overlay';
import { TextField } from '@/components/ui/standard/Field';
import { ChoiceButtons } from '@/components/ui/standard/ChoiceButtons';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { Num } from '@/components/ui/standard/Num';
import { latinDigits } from '@/components/ui/standard/format';
import { numberUnits, type BathroomKind, type CodeMatch, type NumberingReset, type ReaderRules } from '@/lib/reader/rules';
import type { ReaderText } from './readerText';

/**
 * The reader's settings (owner: "these things should be customizable"): the company's AI reading
 * switch, and this project's rules for unit codes, bathrooms and tax. Saving applies them to the
 * review table again; values a person typed there stay.
 */
export function ReaderSettings({ open, onClose, t, rules, enabled, canManage, onSave }: {
  open: boolean;
  onClose: () => void;
  t: ReaderText;
  rules: ReaderRules;
  enabled: boolean;
  canManage: boolean;
  onSave: (rules: ReaderRules, enabled: boolean) => Promise<void>;
}) {
  const [draft, setDraft] = useState(rules);
  const [on, setOn] = useState(enabled);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<{ message: string; attempt: number } | null>(null);
  useEffect(() => { if (open) { setDraft(rules); setOn(enabled); setFailure(null); } }, [open, rules, enabled]);
  const example = numberUnits([{ building: 'B1', floor: 'الأرضي', model: 'A' }, { building: 'B1', floor: 'الأول', model: 'A' }], draft).join(' · ');
  const tax = String(draft.taxRate);
  const save = async (): Promise<void> => {
    setBusy(true);
    try {
      await onSave(draft, on);
      onClose();
    } catch (err) {
      setFailure({ message: err instanceof Error ? err.message : String(err), attempt: (failure?.attempt ?? 0) + 1 });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Overlay
      open={open}
      onClose={onClose}
      title={t.settings}
      primary={canManage ? { label: t.saveSettings, onClick: save, busy } : undefined}
      secondary={{ label: t.cancel, onClick: onClose, initialFocus: true }}
    >
      <div className="reader__settings">
        {!canManage && <p className="reader__note">{t.noSettingsPermission}</p>}
        {failure && <FailureBanner message={failure.message} attempt={failure.attempt} onClose={() => setFailure(null)} />}
        <fieldset disabled={!canManage} style={{ border: 0, margin: 0, padding: 0, display: 'contents' }}>
          <div>
            <ChoiceButtons label={t.readerOn} options={[{ value: 'on', label: t.on }, { value: 'off', label: t.offWord }]} value={on ? 'on' : 'off'} onChange={(v) => setOn(v === 'on')} />
            <p className="reader__field-note">{t.readerOnHint}</p>
          </div>
          <ChoiceButtons
            label={t.codeMatch}
            options={(['exact', 'ignore_letters_zeros', 'last_number', 'pattern'] as CodeMatch[]).map((v) => ({ value: v, label: t.codeMatchOptions[v]! }))}
            value={draft.codeMatch}
            onChange={(v) => setDraft({ ...draft, codeMatch: v as CodeMatch })}
          />
          {draft.codeMatch === 'pattern' && (
            <TextField id="reader-code-pattern" label={t.codePattern} hint={t.codePatternHint} value={draft.codePattern ?? ''} dir="ltr"
              onChange={(v) => setDraft({ ...draft, codePattern: v || null })} />
          )}
          <TextField id="reader-numbering" label={t.numbering} hint={t.numberingHint} value={draft.numberingTemplate} dir="ltr"
            onChange={(v) => setDraft({ ...draft, numberingTemplate: v || '{seq:02}' })}
            support={<span className="reader__note">{t.preview}: <Num>{example}</Num></span>} />
          <ChoiceButtons
            label={t.numberingReset}
            options={(['project', 'building', 'floor'] as NumberingReset[]).map((v) => ({ value: v, label: t.resetOptions[v]! }))}
            value={draft.numberingReset}
            onChange={(v) => setDraft({ ...draft, numberingReset: v as NumberingReset })}
          />
          <TextField id="reader-numbering-start" label={t.numberingStart} value={String(draft.numberingStart)} inputMode="numeric" dir="ltr"
            onChange={(v) => { const n = Number(latinDigits(v)); if (Number.isFinite(n) && n >= 0) setDraft({ ...draft, numberingStart: Math.floor(n) }); }} />
          <ChoiceButtons
            multiple
            label={t.bathrooms}
            options={(['full', 'guest', 'maid'] as BathroomKind[]).map((v) => ({ value: v, label: t.bathroomOptions[v]! }))}
            value={draft.bathroomKinds}
            onChange={(v) => setDraft({ ...draft, bathroomKinds: v as BathroomKind[] })}
          />
          <TextField id="reader-tax" label={t.taxRate} hint={t.taxHint} value={tax} inputMode="decimal" dir="ltr"
            onChange={(v) => { const n = Number(latinDigits(v)); if (Number.isFinite(n) && n >= 0 && n <= 50) setDraft({ ...draft, taxRate: n }); }} />
        </fieldset>
      </div>
    </Overlay>
  );
}
