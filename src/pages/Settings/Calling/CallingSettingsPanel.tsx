import { useEffect, useState } from 'react';
import Button from '@/components/ui/Button';
import Input from '@/components/ui/Input';
import { readCallingSettings, saveCallingSettings } from './api';
import { EMPTY_SETTINGS, type CallingProvider, type CallingSettings } from './types';

interface Props {
  isAr: boolean;
  canContactSync: boolean;
  canTranscribe: boolean;
  provider: CallingProvider | null;
}

function Switch({ checked, disabled, onChange, label }: { checked: boolean; disabled: boolean; onChange: () => void; label: string }) {
  return <button type="button" role="switch" aria-label={label} aria-checked={checked} aria-busy={disabled} disabled={disabled} onClick={onChange}
    className="min-h-11 min-w-14 flex items-center shrink-0" >
    <span className="relative block h-8 w-14 rounded-full border" style={{ backgroundColor: checked ? '#2F5634' : '#E8D9C0', borderColor: checked ? '#2F5634' : 'rgba(107,66,38,0.30)' }}>
      <span className={`absolute top-1 h-6 w-6 rounded-full bg-white shadow transition-transform ${checked ? 'translate-x-6 rtl:-translate-x-6' : 'translate-x-1 rtl:-translate-x-1'}`} />
    </span>
  </button>;
}

export default function CallingSettingsPanel({ isAr, canContactSync, canTranscribe, provider }: Props) {
  const [settings, setSettings] = useState<CallingSettings>(EMPTY_SETTINGS);
  const [retention, setRetention] = useState('');
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState('');
  useEffect(() => {
    let live = true;
    void readCallingSettings().then(value => { if (live) { setSettings(value); setRetention(value.recording_retention_days?.toString() ?? ''); setLoaded(true); } })
      .catch(() => { if (live) setError(isAr ? 'تعذر قراءة الإعدادات. أعد تحميل الصفحة.' : 'Settings could not be read. Reload the page.'); });
    return () => { live = false; };
  }, [isAr]);
  const save = async (next: CallingSettings, days: number | null, success: string) => {
    setBusy(true); setError(''); setSaved('');
    try {
      const value = await saveCallingSettings(next, days);
      setSettings(value); setRetention(value.recording_retention_days?.toString() ?? ''); setSaved(success);
    } catch { setError(isAr ? 'لم تُحفظ الإعدادات. أعد قراءتها وحاول مرة أخرى.' : 'Settings were not saved. Read them again and retry.'); }
    finally { setBusy(false); }
  };
  const saveRetention = async () => {
    const days = retention.trim() === '' ? null : Number(retention);
    if (days !== null && (!Number.isInteger(days) || days < 1 || days > 3650)) {
      setError(isAr ? 'أدخل عدداً صحيحاً من 1 إلى 3650، أو اترك الحقل فارغاً للاحتفاظ بالتسجيلات.' : 'Enter a whole number from 1 to 3650, or leave it empty to keep recordings.');
      return;
    }
    await save(settings, days, isAr ? 'حُفظت مدة الاحتفاظ' : 'Retention saved');
  };
  const toggle = async (key: 'contact_sync' | 'own_transcription') => {
    const next = { ...settings, [key]: !settings[key] };
    await save(next, settings.recording_retention_days, isAr ? 'حُفظ الخيار' : 'Option saved');
  };
  return (
    <section className="rounded-2xl border border-sand/30 bg-white p-5 md:p-6" aria-labelledby="calling-options">
      <h2 id="calling-options" className="text-xl font-bold text-chocolate">{isAr ? 'خيارات المكالمات والتسجيلات' : 'Call and recording options'}</h2>
      {!loaded && !error && <p className="text-sm text-chocolate mt-4">{isAr ? 'جارٍ قراءة الإعدادات…' : 'Reading settings…'}</p>}
      {loaded && <div className="mt-5 space-y-5">
        {provider === 'hatif' ? <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h3 className="text-base font-bold text-charcoal">{isAr ? 'مزامنة أسماء العملاء' : 'Contact name sync'}</h3>
            <p className="text-sm text-chocolate mt-1">{isAr ? 'تظهر أسماء العملاء في تطبيق هاتف المزود. لا يغير التطبيق اسماً كتبته هناك بنفسك.' : 'Shows client names in the provider’s phone app. It keeps a name you typed there yourself.'}</p>
          </div>
          {canContactSync ? <Switch checked={settings.contact_sync} disabled={busy} onChange={() => void toggle('contact_sync')} label={isAr ? 'مزامنة أسماء العملاء' : 'Contact name sync'} /> : <span className="text-sm text-chocolate">{settings.contact_sync ? (isAr ? 'مفعّلة' : 'On') : (isAr ? 'متوقفة' : 'Off')}</span>}
        </div> : <p className="text-sm text-chocolate">{isAr ? 'مزامنة أسماء العملاء متاحة مع هاتف فقط؛ لا يحتاج مقسم هذا الخيار.' : 'Contact name sync is available with Hatif only; Maqsam does not use this option.'}</p>}
        <div className="flex items-start justify-between gap-4 border-t border-sand/30 pt-5">
          <div>
            <h3 className="text-base font-bold text-charcoal">{isAr ? 'التفريغ الصوتي بالذكاء الاصطناعي' : 'Your own AI transcription'}</h3>
            <p className="text-sm text-chocolate mt-1">{isAr ? 'يفرغ التسجيل الذي لا يحتوي نصاً، ولا يستبدل أي نص موجود. يُحسب ضمن استخدام الذكاء الاصطناعي ويُدفع من ميزانيته.' : 'Transcribes recordings without a transcript and never replaces existing text. Billed as AI use from its budget.'}</p>
          </div>
          {canTranscribe ? <Switch checked={settings.own_transcription} disabled={busy} onChange={() => void toggle('own_transcription')} label={isAr ? 'التفريغ الصوتي بالذكاء الاصطناعي' : 'AI transcription'} /> : <span className="text-sm text-chocolate">{settings.own_transcription ? (isAr ? 'مفعّل' : 'On') : (isAr ? 'متوقف' : 'Off')}</span>}
        </div>
        <div className="border-t border-sand/30 pt-5">
          <Input type="number" inputMode="numeric" min={1} max={3650} step={1} dir="ltr" label={isAr ? 'الاحتفاظ بالتسجيلات (بالأيام)' : 'Recording retention (days)'} value={retention} onChange={event => { setRetention(event.target.value); setSaved(''); }} className="min-h-14 text-base max-w-xs" />
          <p className="text-sm text-chocolate mt-2">{isAr ? 'اتركه فارغاً للاحتفاظ بكل التسجيلات. لن يحذف التطبيق التسجيلات تلقائياً بعد.' : 'Leave empty to keep every recording. The app does not automatically delete recordings.'}</p>
          <Button variant="secondary" className="min-h-12 w-full sm:w-auto mt-3" disabled={busy} onClick={() => void saveRetention()}>{isAr ? 'حفظ مدة الاحتفاظ' : 'Save retention'}</Button>
        </div>
        <div aria-live="polite">{busy && <p className="text-sm text-chocolate">{isAr ? 'جارٍ الحفظ…' : 'Saving…'}</p>}{saved && !busy && <p role="status" className="text-sm" style={{ color: '#2F5634' }}>{saved}</p>}</div>
        {error && <p role="alert" className="text-sm rounded-xl p-3" style={{ color: '#8E2F22', backgroundColor: '#F6DED8' }}>{error}</p>}
      </div>}
      {!loaded && error && <p role="alert" className="text-sm mt-4" style={{ color: '#8E2F22' }}>{error}</p>}
    </section>
  );
}
