import { useEffect, useId, useRef, useState } from 'react';
import Button from '@/components/ui/Button';
import { useHas } from '@/lib/access/useAccess';
import { normalizeRegaLicence, validRegaLicence } from '@/lib/marketingCompliance/preflight';
import { saveConflictText } from '@/lib/parties/errors';
import { useAppStore } from '@/stores/appStore';
import type { AppRecord } from '@/types';

export function ProjectRegaLicenceCard({ record }: { record: AppRecord }) {
  const ar = useAppStore(state => state.language === 'ar');
  const saveRecord = useAppStore(state => state.saveRecord);
  const canEdit = useHas('inventory', 'projects.edit');
  const text = (arabic: string, english: string) => ar ? arabic : english;
  const id = useId();
  const expectedVersion = useRef<number | null>(record.version ?? null);
  const stored = normalizeRegaLicence(typeof record.data.rega_ad_licence === 'string' || typeof record.data.rega_ad_licence === 'number'
    ? String(record.data.rega_ad_licence)
    : '');
  const [value, setValue] = useState(stored);
  const [touched, setTouched] = useState(false);
  const [saving, setSaving] = useState(false);
  const [state, setState] = useState<'idle' | 'saved' | 'queued' | 'conflict'>('idle');
  const [error, setError] = useState('');
  const [reloading, setReloading] = useState(false);
  useEffect(() => {
    expectedVersion.current = record.version ?? null;
    setValue(normalizeRegaLicence(typeof record.data.rega_ad_licence === 'string' || typeof record.data.rega_ad_licence === 'number'
      ? String(record.data.rega_ad_licence)
      : ''));
    setTouched(false);
    setState('idle');
    setError('');
  }, [record.id]);

  const normalized = normalizeRegaLicence(value);
  const malformed = Boolean(normalized && !validRegaLicence(normalized));
  const validation = touched && malformed
    ? text('أدخل من 7 إلى 12 رقماً فقط، ثم احفظ.', 'Enter 7 to 12 digits only, then save.')
    : '';
  const dirty = normalized !== stored;
  useEffect(() => {
    if (state !== 'idle' || dirty) return;
    expectedVersion.current = record.version ?? null;
    setValue(stored);
  }, [record.id, record.version, stored, state, dirty]);

  /** After a conflict: take the stored value and version, dropping the entry that lost. */
  async function loadLatest() {
    setReloading(true);
    try {
      await useAppStore.getState().refreshRecordById(record.id);
      const fresh = (useAppStore.getState().records[record.model_id] ?? []).find(item => item.id === record.id) ?? record;
      const raw = fresh.data.rega_ad_licence;
      expectedVersion.current = fresh.version ?? null;
      setValue(normalizeRegaLicence(typeof raw === 'string' || typeof raw === 'number' ? String(raw) : ''));
      setTouched(false);
      setState('idle');
      setError('');
    } catch {
      setError(text('تعذر تحميل أحدث نسخة. تحقق من الاتصال ثم أعد المحاولة.', 'The latest version could not be loaded. Check your connection and try again.'));
    } finally {
      setReloading(false);
    }
  }

  async function save() {
    setTouched(true);
    if (malformed || saving) return;
    setSaving(true);
    setError('');
    try {
      const result = await saveRecord({
        ...record,
        data: { ...record.data, rega_ad_licence: normalized || null },
      }, { expectedVersion: expectedVersion.current });
      if (result.status === 'conflict') {
        setState('conflict');
        setError(saveConflictText(result, ar));
      } else if (result.status === 'queued') {
        setState('queued');
        setError(text('حُفظ التغيير على هذا الجهاز وينتظر المزامنة؛ لم يُحفظ على الخادم بعد.', 'The change is saved on this device and awaiting sync; it is not saved on the server yet.'));
      } else {
        expectedVersion.current = (useAppStore.getState().records[record.model_id] ?? [])
          .find(item => item.id === record.id)?.version ?? expectedVersion.current;
        setValue(normalized);
        setState('saved');
      }
    } catch {
      setState('conflict');
      setError(text('لم يُحفظ رقم الترخيص. تحقق من الاتصال ثم أعد المحاولة؛ النص الذي أدخلته ما زال هنا.', 'The licence was not saved. Check your connection and try again; your entry is still here.'));
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="card p-5 space-y-4" dir={ar ? 'rtl' : 'ltr'}>
      <div>
        <h3 className="font-bold text-chocolate">{text('ترخيص الإعلان العقاري', 'REGA advertising licence')}</h3>
        <p className="text-base text-charcoal mt-2">
          {text('رقم هيئة العقار المستخدم في منشورات وإعلانات هذا المشروع. يجب كتابته في النص أو على التصميم.', 'The REGA number used in this project’s posts and ads. It must appear in the caption or on the design.')}
        </p>
      </div>
      <div>
        <label htmlFor={id} className="block text-base font-bold text-charcoal mb-2">
          {text('رقم ترخيص الإعلان العقاري', 'Real-estate advertising licence number')}
        </label>
        <input
          id={id}
          type="text"
          inputMode="numeric"
          autoComplete="off"
          dir="ltr"
          className="min-h-14 w-full rounded-xl border border-sand bg-white px-4 text-base text-charcoal"
          value={value}
          readOnly={!canEdit}
          aria-invalid={Boolean(validation)}
          aria-describedby={validation ? `${id}-error` : undefined}
          onBlur={() => setTouched(true)}
          onChange={event => {
            setValue(event.target.value);
            setState('idle');
            setError('');
          }}
        />
        <p className="text-sm text-charcoal mt-2">
          {text('من 7 إلى 12 رقماً. تُقبل الأرقام العربية وتُحوّل إلى 0–9 عند الحفظ.', '7 to 12 digits. Arabic digits are accepted and normalized on save.')}
        </p>
      </div>
      {(validation || error) && (
        <div id={validation ? `${id}-error` : undefined} className="rounded-xl bg-[#F6DED8] p-3 text-base text-[#8E2F22]" role="alert">
          {validation || error}
        </div>
      )}
      {canEdit ? (
        <div className="flex flex-wrap items-center gap-3">
          <Button type="button" disabled={saving || !dirty || (touched && malformed)} onClick={() => void save()}>
            {saving
              ? text('جارٍ حفظ الترخيص…', 'Saving licence…')
              : state === 'saved' && !dirty
                ? text('حُفظ رقم الترخيص', 'Licence saved')
                : text('حفظ رقم الترخيص', 'Save licence number')}
          </Button>
          {!dirty && state === 'idle' && <span className="text-sm text-charcoal">{text('لا تغييرات للحفظ.', 'No changes to save.')}</span>}
          {state === 'conflict' && (
            <Button type="button" variant="secondary" disabled={reloading || saving} onClick={() => void loadLatest()}>
              {reloading ? text('جارٍ تحميل أحدث نسخة…', 'Loading the latest version…') : text('تحميل أحدث نسخة', 'Load the latest version')}
            </Button>
          )}
        </div>
      ) : (
        <p className="text-sm text-charcoal">{text('يمكن لمن يملك صلاحية تعديل المشاريع تغيير الرقم.', 'Someone with project edit permission can change this number.')}</p>
      )}
    </section>
  );
}
