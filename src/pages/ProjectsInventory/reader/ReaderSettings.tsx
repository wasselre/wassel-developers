import { useEffect, useState } from 'react';
import { Overlay } from '@/components/ui/standard/Overlay';
import { TextField } from '@/components/ui/standard/Field';
import { Choices } from './Choices';
import { CodeBuilder } from './CodeBuilder';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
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
  // A code needs the running number, or every unit without one would get the same code; a match pattern needs the unit number.
  const numberingProblem = draft.numberingTemplate.includes('{seq') ? undefined : t.numberingSeqMissing;
  const patternProblem = draft.codeMatch === 'pattern' && !(draft.codePattern ?? '').includes('{number}') ? t.patternNumberMissing : undefined;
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
      primary={canManage ? { label: t.saveSettings, onClick: save, busy, disabledReason: numberingProblem ?? patternProblem } : undefined}
      secondary={{ label: t.cancel, onClick: onClose, initialFocus: true }}
    >
      <div className="reader__settings">
        {!canManage && <p className="reader__note">{t.noSettingsPermission}</p>}
        {failure && <FailureBanner message={failure.message} attempt={failure.attempt} onClose={() => setFailure(null)} />}
        <fieldset disabled={!canManage} style={{ border: 0, margin: 0, padding: 0, display: 'contents' }}>
          <div>
            <Choices label={t.readerOn} options={[{ value: 'on', label: t.on }, { value: 'off', label: t.offWord }]} value={on ? 'on' : 'off'} onChange={(v) => setOn(v === 'on')} />
            <p className="reader__field-note">{t.readerOnHint}</p>
          </div>
          <Choices
            label={t.codeMatch}
            options={(['exact', 'ignore_letters_zeros', 'last_number', 'pattern'] as CodeMatch[]).map((v) => ({ value: v, label: t.codeMatchOptions[v]! }))}
            value={draft.codeMatch}
            onChange={(v) => setDraft({ ...draft, codeMatch: v as CodeMatch })}
          />
          {draft.codeMatch === 'pattern' && (
            <CodeBuilder label={t.codePattern} template={draft.codePattern ?? ''} offered={['building', 'floor', 'number', 'text']} t={t}
              onChange={(v) => setDraft({ ...draft, codePattern: v || null })} problem={patternProblem} />
          )}
          <CodeBuilder label={t.numbering} template={draft.numberingTemplate} offered={['building', 'floor', 'model', 'seq', 'text']} t={t}
            onChange={(v) => setDraft({ ...draft, numberingTemplate: v })} example={numberingProblem ? undefined : example} problem={numberingProblem} />
          <Choices
            label={t.numberingReset}
            options={(['project', 'building', 'floor', 'model'] as NumberingReset[]).map((v) => ({ value: v, label: t.resetOptions[v]! }))}
            value={draft.numberingReset}
            onChange={(v) => setDraft({ ...draft, numberingReset: v as NumberingReset })}
          />
          {draft.numberingReset === 'model' && !draft.numberingTemplate.includes('{model}') && <p className="reader__field-problem">{t.perModelNoModel}</p>}
          <TextField id="reader-numbering-start" label={t.numberingStart} value={String(draft.numberingStart)} inputMode="numeric" dir="ltr"
            onChange={(v) => { const n = Number(latinDigits(v)); if (Number.isFinite(n) && n >= 0) setDraft({ ...draft, numberingStart: Math.floor(n) }); }} />
          <Choices
            multiple
            label={t.bathrooms}
            options={(['full', 'guest', 'maid'] as BathroomKind[]).map((v) => ({ value: v, label: t.bathroomOptions[v]! }))}
            value={draft.bathroomKinds}
            onChange={(v) => setDraft({ ...draft, bathroomKinds: v as BathroomKind[] })}
          />
          <p className="reader__field-note">{t.bathroomsHint}</p>
          <TextField id="reader-tax" label={t.taxRate} hint={t.taxHint} value={tax} inputMode="decimal" dir="ltr"
            onChange={(v) => { const n = Number(latinDigits(v)); if (Number.isFinite(n) && n >= 0 && n <= 50) setDraft({ ...draft, taxRate: n }); }} />
        </fieldset>
      </div>
    </Overlay>
  );
}
