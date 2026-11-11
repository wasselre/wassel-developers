import { useEffect, useState } from 'react';
import Button from '@/components/ui/Button';
import Input from '@/components/ui/Input';
import { readCallingSettings, saveCallingSettings } from './api';
import { EMPTY_SETTINGS, type CallingSettings } from './types';

interface Props {
  isAr: boolean;
  canContactSync: boolean;
  canTranscribe: boolean;
}

export default function CallingSettingsPanel({ isAr, canContactSync, canTranscribe }: Props) {
  const [settings, setSettings] = useState<CallingSettings>(EMPTY_SETTINGS);
  const [retention, setRetention] = useState('');
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    let live = true;
    void readCallingSettings().then(value => { if (live) { setSettings(value); setRetention(value.recording_retention_days?.toString() ?? ''); setLoaded(true); } })
      .catch(() => { if (live) setError(isAr ? 'تعذر قراءة الإعدادات. أعد تحميل الصفحة.' : 'Settings could not be read. Reload the page.'); });
    return () => { live = false; };
  }, [isAr]);
  const save = async () => {
    const days = retention.trim() === '' ? null : Number(retention);
    if (days !== null && (!Number.isInteger(days) || days < 1 || days > 3650)) {
      setError(isAr ? 'أدخل عدداً صحيحاً من 1 إلى 3650، أو اترك الحقل فارغاً للاحتفاظ بالتسجيلات.' : 'Enter a whole number from 1 to 3650, or leave it empty to keep recordings.');
      return;
    }
    setBusy(true); setError(''); setSaved(false);
    try {
      const next = await saveCallingSettings(settings, days);
      setSettings(next); setRetention(next.recording_retention_days?.toString() ?? ''); setSaved(true);
    } catch { setError(isAr ? 'لم تُحفظ الإعدادات. أعد قراءتها وحاول مرة أخرى.' : 'Settings were not saved. Read them again and retry.'); }
    finally { setBusy(false); }
  };
  const toggle = (key: 'contact_sync' | 'own_transcription') => { setSettings(current => ({ ...current, [key]: !current[key] })); setSaved(false); };
  return (
    <section className="rounded-2xl border border-sand/30 bg-white p-5 md:p-6" aria-labelledby="calling-options">
      <h2 id="calling-options" className="text-xl font-bold text-chocolate">{isAr ? 'خيارات المكالمات والتسجيلات' : 'Call and recording options'}</h2>
      {!loaded && !error && <p className="text-sm text-chocolate mt-4">{isAr ? 'جارٍ قراءة الإعدادات…' : 'Reading settings…'}</p>}
      {loaded && <div className="mt-5 space-y-5">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h3 className="text-base font-bold text-charcoal">{isAr ? 'مزامنة أسماء العملاء' : 'Contact name sync'}</h3>
            <p className="text-sm text-chocolate mt-1">{isAr ? 'تظهر أسماء العملاء في تطبيق هاتف المزود. لا يغير التطبيق اسماً كتبته هناك بنفسك.' : 'Shows client names in the provider’s phone app. It keeps a name you typed there yourself.'}</p>
          </div>
          {canContactSync ? <button type="button" role="switch" aria-checked={settings.contact_sync} onClick={() => toggle('contact_sync')} className="min-h-11 min-w-11 rounded-xl border border-sand/30 px-3 text-sm font-bold shrink-0" style={{ color: settings.contact_sync ? '#2F5634' : '#6B4226', backgroundColor: settings.contact_sync ? '#E2ECDF' : '#E8D9C0' }}>{settings.contact_sync ? (isAr ? 'مفعّلة' : 'On') : (isAr ? 'متوقفة' : 'Off')}</button> : <span className="text-sm text-chocolate">{settings.contact_sync ? (isAr ? 'مفعّلة' : 'On') : (isAr ? 'متوقفة' : 'Off')}</span>}
        </div>
        <div className="flex items-start justify-between gap-4 border-t border-sand/30 pt-5">
          <div>
            <h3 className="text-base font-bold text-charcoal">{isAr ? 'التفريغ الصوتي بالذكاء الاصطناعي' : 'Your own AI transcription'}</h3>
            <p className="text-sm text-chocolate mt-1">{isAr ? 'يفرغ التسجيل الذي لا يحتوي نصاً، ولا يستبدل أي نص موجود. يُحسب ضمن استخدام الذكاء الاصطناعي ويُدفع من ميزانيته.' : 'Transcribes recordings without a transcript and never replaces existing text. Billed as AI use from its budget.'}</p>
          </div>
          {canTranscribe ? <button type="button" role="switch" aria-checked={settings.own_transcription} onClick={() => toggle('own_transcription')} className="min-h-11 min-w-11 rounded-xl border border-sand/30 px-3 text-sm font-bold shrink-0" style={{ color: settings.own_transcription ? '#2F5634' : '#6B4226', backgroundColor: settings.own_transcription ? '#E2ECDF' : '#E8D9C0' }}>{settings.own_transcription ? (isAr ? 'مفعّل' : 'On') : (isAr ? 'متوقف' : 'Off')}</button> : <span className="text-sm text-chocolate">{settings.own_transcription ? (isAr ? 'مفعّل' : 'On') : (isAr ? 'متوقف' : 'Off')}</span>}
        </div>
        <div className="border-t border-sand/30 pt-5">
          <Input type="number" inputMode="numeric" min={1} max={3650} step={1} dir="ltr" label={isAr ? 'الاحتفاظ بالتسجيلات (بالأيام)' : 'Recording retention (days)'} value={retention} onChange={event => { setRetention(event.target.value); setSaved(false); }} className="min-h-14 text-base max-w-xs" />
          <p className="text-sm text-chocolate mt-2">{isAr ? 'اتركه فارغاً للاحتفاظ بكل التسجيلات. الافتراضي فارغ؛ لن تُحذف التسجيلات تلقائياً حتى تكتمل مهمة الحذف المجدولة لاحقاً.' : 'Leave empty to keep every recording. Empty is the default; automatic deletion waits for the follow-up retention job.'}</p>
        </div>
        {error && <p role="alert" className="text-sm rounded-xl p-3" style={{ color: '#8E2F22', backgroundColor: '#F6DED8' }}>{error}</p>}
        <Button variant="secondary" className="min-h-12 w-full sm:w-auto" disabled={busy} onClick={() => void save()} aria-live="polite">{saved ? (isAr ? 'حُفظت الإعدادات' : 'Settings saved') : busy ? (isAr ? 'جارٍ الحفظ…' : 'Saving…') : (isAr ? 'حفظ الخيارات' : 'Save options')}</Button>
      </div>}
      {!loaded && error && <p role="alert" className="text-sm mt-4" style={{ color: '#8E2F22' }}>{error}</p>}
    </section>
  );
}
