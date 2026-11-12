import { useEffect, useId, useState } from 'react';
import { CheckCircle2 } from 'lucide-react';
import { useHas } from '@/lib/access/useAccess';
import { complianceErrorText, saveContentRegaLicence } from '@/lib/marketingCompliance/client';
import { normalizeRegaLicence, validRegaLicence } from '@/lib/marketingCompliance/preflight';
import { useAppStore } from '@/stores/appStore';
import { Field } from '../StudioForms';

export function ContentRegaLicenceField({
  contentId,
  licence,
  inheritedLicence,
  onSaved,
}: {
  contentId: string;
  licence?: string | null;
  inheritedLicence?: string | null;
  onSaved?: () => void | Promise<void>;
}) {
  const canView = useHas('marketing', 'content.view');
  const canEdit = useHas('marketing', 'studio.approve');
  const ar = useAppStore(state => state.language === 'ar');
  const text = (arabic: string, english: string) => ar ? arabic : english;
  const errorId = useId();
  const [value, setValue] = useState(normalizeRegaLicence(licence));
  const [touched, setTouched] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    setValue(normalizeRegaLicence(licence));
    setTouched(false);
    setError('');
    setSaved(false);
  }, [contentId, licence]);

  if (!canView) return null;
  const normalized = normalizeRegaLicence(value);
  const malformed = Boolean(normalized && !validRegaLicence(normalized));
  const validation = touched && malformed
    ? text('أدخل من 7 إلى 12 رقماً فقط، أو اترك الحقل فارغاً لاستخدام ترخيص المشروع.', 'Enter 7 to 12 digits only, or leave this blank to inherit the project licence.')
    : '';
  const dirty = normalized !== normalizeRegaLicence(licence);

  async function save() {
    setTouched(true);
    setSaved(false);
    if (malformed || saving) return;
    setSaving(true);
    setError('');
    try {
      await saveContentRegaLicence(contentId, normalized);
      setValue(normalized);
      setSaved(true);
      await onSaved?.();
    } catch (cause) {
      setError(complianceErrorText(cause, ar));
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="app-card" dir={ar ? 'rtl' : 'ltr'}>
      <h3 className="app-panel-title">{text('ترخيص الإعلان العقاري للمحتوى', 'Content REGA advertising licence')}</h3>
      <p className="app-sidebar-note">
        {text('رقم خاص بهذا المحتوى. اتركه فارغاً لاستخدام رقم ترخيص المشروع.', 'A licence specific to this content. Leave it blank to inherit the project licence.')}
        {inheritedLicence
          ? <> {text('ترخيص المشروع الحالي:', 'Current project licence:')} <bdi dir="ltr">{normalizeRegaLicence(inheritedLicence)}</bdi></>
          : <> {text('لا يوجد رقم محفوظ في بطاقة المشروع.', 'The project card has no licence number.')}</>}
      </p>
      <Field
        label={text('رقم ترخيص هيئة العقار', 'REGA licence number')}
        hint={text('من 7 إلى 12 رقماً. يقبل الأرقام العربية ويحولها إلى 0–9 عند الحفظ.', '7 to 12 digits. Arabic digits are accepted and normalized on save.')}
      >
        <input
          type="text"
          inputMode="numeric"
          autoComplete="off"
          aria-label={text('رقم ترخيص هيئة العقار', 'REGA licence number')}
          dir="ltr"
          value={value}
          readOnly={!canEdit}
          aria-invalid={Boolean(validation)}
          aria-describedby={validation ? errorId : undefined}
          onBlur={() => setTouched(true)}
          onChange={event => {
            setValue(event.target.value);
            setSaved(false);
            setError('');
          }}
        />
      </Field>
      {validation && <p id={errorId} className="app-notice danger" role="alert">{validation}</p>}
      {error && <div className="app-notice danger" role="alert">{error}</div>}
      {canEdit && (
        <div className="app-meta-row" style={{ marginTop: 12 }}>
          <button type="button" className="app-btn primary" disabled={saving || !dirty || (touched && malformed)} onClick={() => void save()}>
            {saving ? text('جارٍ حفظ الترخيص…', 'Saving licence…') : text('حفظ رقم الترخيص', 'Save licence number')}
          </button>
          {saved && !dirty && (
            <span className="app-status success" role="status">
              <CheckCircle2 size={15} aria-hidden="true" /> {text('حُفظ رقم الترخيص', 'Licence saved')}
            </span>
          )}
          {!saved && !dirty && !saving && <span className="app-sidebar-note">{text('لا تغييرات للحفظ.', 'No changes to save.')}</span>}
        </div>
      )}
      {!canEdit && <p className="app-sidebar-note">{text('يمكن لمن يملك صلاحية اعتماد المحتوى تعديل الرقم.', 'Someone with content approval permission can edit this number.')}</p>}
    </section>
  );
}
