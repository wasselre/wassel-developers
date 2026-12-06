/**
 * Technical settings: who is told when a WhatsApp line drops (connections.alerts.manage),
 * and how long a drop may last before anyone is told. The database checks the permission
 * and every value. Details: docs/whatsapp/line-alerts.md.
 * The people are chosen in one search box with chips (Task 1, 6 Dec 2026), not a long checklist.
 */
import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { useAppStore } from '@/stores/appStore';
import { useHas } from '@/lib/access/useAccess';
import { lineAlertsApi, type LineAlertSettings, type LineAlertsApi } from '@/lib/whatsappLine/client';
import { Button } from '@/components/ui/standard/Button';
import { TextField } from '@/components/ui/standard/Field';
import { FailedState, LoadingShapes } from '@/components/ui/standard/States';
import { MultiSearchPicker } from '@/components/ui/standard/MultiSearchPicker';
import '@/pages/WhatsAppCloud/ui/waui.css';
import { LineNotice } from './WhatsAppLineControls';

/** The calls the panel makes; the local preview hands it sample ones. */
export const LineAlertsApiContext = createContext<LineAlertsApi>(lineAlertsApi);

export default function WhatsAppLineAlertsPanel({ api: given }: { api?: LineAlertsApi }) {
  const fromContext = useContext(LineAlertsApiContext);
  const api = given ?? fromContext;
  const isAr = useAppStore((s) => s.language === 'ar');
  const allowed = useHas('technical', 'connections.alerts.manage');
  const t = (en: string, ar: string) => (isAr ? ar : en);
  const [data, setData] = useState<LineAlertSettings | null>(null);
  const [chosen, setChosen] = useState<string[]>([]);
  const [grace, setGrace] = useState('3');
  const [error, setError] = useState('');
  const [failures, setFailures] = useState(0);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);

  const show = (s: LineAlertSettings) => { setData(s); setChosen(s.recipient_user_ids); setGrace(String(s.grace_minutes)); };
  const load = useCallback(async (): Promise<boolean> => {
    setError('');
    try { show(await api.load()); setFailures(0); return true; } catch (e) { setFailures((n) => n + 1); setError(e instanceof Error ? e.message : String(e)); return false; }
  }, [api]);
  // FailedState expects a retry that rejects when it fails again, so the banner says so.
  const retry = async () => { if (!(await load())) throw new Error('line alerts still unreadable'); };
  useEffect(() => { if (allowed) void load(); }, [allowed, load]);

  if (!allowed) return <p className="wa-card wa-note">{t('Your role cannot change these settings.', 'دورك لا يسمح بتغيير هذه الإعدادات.')}</p>;
  if (!data) return <div className="wa-card">
    {failures > 0 ? <FailedState attempt={failures} onRetry={retry} message={t('The alert settings could not be read. Nothing was changed. Try again.', 'تعذّرت قراءة إعدادات التنبيه. لم يتغيّر شيء. أعد المحاولة.')} />
      : <LoadingShapes variant="form" label={t('Loading…', 'جارٍ التحميل…')} />}
  </div>;

  const minutes = Number(grace);
  const graceError = grace.trim() === '' || !Number.isInteger(minutes) || minutes < 0 || minutes > 60
    ? t('Write a whole number of minutes from 0 to 60.', 'اكتب عدداً صحيحاً من الدقائق من 0 إلى 60.') : undefined;
  const save = async () => {
    if (graceError) return;
    setBusy(true); setError(''); setSaved(false);
    try {
      show(await api.save(chosen, minutes, data.version));
      setSaved(true);
    } catch (e) {
      const m = e instanceof Error ? e.message : String(e);
      setError(/version_mismatch/.test(m) ? t('Someone else changed this. Reload and try again.', 'غيّر شخص آخر هذه الإعدادات. أعد التحميل وحاول مرة أخرى.') : m);
    } finally { setBusy(false); }
  };
  const people = data.people.map((p) => ({ value: p.id, label: (isAr ? p.name_ar || p.name_en : p.name_en || p.name_ar) || t('No name', 'بلا اسم') }));

  return <div dir={isAr ? 'rtl' : 'ltr'} className="wa-card">
    <div className="wa-section-head"><div>
      <h2>{t('Who is told when a WhatsApp line drops', 'من يُبلَّغ عند انقطاع خط واتساب')}</h2>
      <p>{t('One notification inside the app per outage, open until the line is back. Never over WhatsApp.', 'تنبيه واحد داخل التطبيق لكل انقطاع، يبقى مفتوحاً حتى يعود الخط. لا يُرسل عبر واتساب أبداً.')}</p>
    </div></div>
    {error && <div style={{ marginBottom: 12 }}><LineNotice tone="error" role="alert">{error}</LineNotice></div>}
    <div className="grid gap-4">
      <MultiSearchPicker label={t('People to tell', 'من يُبلَّغ')} options={people} value={chosen} disabled={busy || people.length === 0}
        onChange={(next) => { setSaved(false); setChosen(next); }}
        addLabel={t('Add people', 'إضافة أشخاص')} searchPlaceholder={t('Search by name', 'ابحث بالاسم')}
        emptyText={people.length === 0 ? t('No active people in the company yet.', 'لا يوجد أشخاص نشطون في الشركة بعد.') : t('Nobody chosen: the Sales supervisor is told.', 'لم يُختر أحد: يُبلَّغ مشرف المبيعات.')} />
      <div style={{ maxWidth: 320 }}>
        <TextField label={t('Wait before telling anyone (minutes)', 'الانتظار قبل إبلاغ أحد (بالدقائق)')} type="text" inputMode="numeric" dir="ltr"
          value={grace} disabled={busy} error={grace.trim() === '' ? undefined : graceError} onChange={(value) => { setSaved(false); setGrace(value.replace(/\D/g, '').slice(0, 2)); }}
          hint={t('A restart takes moments, so a short wait keeps it quiet. Automated messages stop at once either way.', 'إعادة التشغيل تستغرق لحظات، والانتظار القصير يمنع تنبيهاً بلا داعٍ. الرسائل الآلية تتوقف فوراً في كل الأحوال.')} />
      </div>
      <div><Button tone="secondary" busy={busy} result={saved ? 'saved' : undefined} onResultEnd={() => setSaved(false)}
        disabledReason={graceError} onClick={() => void save()}>{t('Save', 'حفظ')}</Button></div>
    </div>
  </div>;
}
