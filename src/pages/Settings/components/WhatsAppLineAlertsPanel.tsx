/**
 * Technical settings: who is told when a WhatsApp line drops (whatsapp.alerts.recipients; Meta's template news also reaches template managers),
 * and how long a drop may last before anyone is told. The database checks the permission
 * and every value. Details: docs/whatsapp/line-alerts.md.
 *
 * One compact card (owner UI rule 16, P13.K5): the chosen people as removable chips with a search to add one, beside
 * the wait in minutes and its save. The explanation is behind ⓘ (P13.S7.1); who is told when nobody is chosen decides
 * what happens, so it stays a visible line (P13.S7.4).
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { BellRing, RefreshCw, X } from 'lucide-react';
import { useAppStore } from '@/stores/appStore';
import { useHas } from '@/lib/access/useAccess';
import { lineAlertsApi, type LineAlertSettings, type LineAlertsApi } from '@/lib/whatsappLine/client';
import { Button, IconButton } from '@/components/ui/standard/Button';
import { TextField } from '@/components/ui/standard/Field';
import { HelpButton } from '@/components/ui/standard/HelpButton';
import { SearchPicker } from '@/components/ui/standard/SearchPicker';
import { LoadingShapes } from '@/components/ui/standard/States';
import '@/components/ui/standard/tokens.css';
import './whatsappLines.css';

/** The picker's value while nobody is being added. */
const NONE = '';

export default function WhatsAppLineAlertsPanel({ api = lineAlertsApi }: { api?: LineAlertsApi }) {
  const isAr = useAppStore((s) => s.language === 'ar');
  const allowed = useHas('whatsapp', 'whatsapp.alerts.recipients');
  const t = (en: string, ar: string) => (isAr ? ar : en);
  const [data, setData] = useState<LineAlertSettings | null>(null);
  const [chosen, setChosen] = useState<string[]>([]);
  const [grace, setGrace] = useState('3');
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);

  const show = (s: LineAlertSettings) => { setData(s); setChosen(s.recipient_user_ids); setGrace(String(s.grace_minutes)); };
  const load = useCallback(async () => {
    setError('');
    try { show(await api.load()); } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  }, [api]);
  useEffect(() => { if (allowed) void load(); }, [allowed, load]);

  const nameOf = useMemo(() => {
    const names = new Map((data?.people ?? []).map((p) => [p.id, isAr ? p.name_ar || p.name_en : p.name_en || p.name_ar]));
    return (id: string) => names.get(id) ?? t('Someone no longer active', 'شخص لم يعد نشطاً');
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, isAr]);

  const title = t('Who is told when a WhatsApp line drops', 'من يُبلَّغ عند انقطاع خط واتساب');
  const head = <div className="wa-card__head"><div className="wa-card__title"><BellRing aria-hidden="true" /><h2>{title}</h2>
    <HelpButton topic={title}>
      <p>{t('Each person gets one in-app notification per outage, and it stays open until the line is back. It never goes over WhatsApp.',
        'يصل كل شخص تنبيه واحد داخل التطبيق لكل انقطاع، ويبقى مفتوحاً حتى يعود الخط. لا يُرسل عبر واتساب أبداً.')}</p>
      <p>{t('A restart takes moments, so a short wait keeps it silent. Automated messages stop at once either way.',
        'إعادة التشغيل تستغرق لحظات، والانتظار القصير يمنع تنبيهاً بلا داعٍ. الرسائل الآلية تتوقف فوراً في كل الأحوال.')}</p>
    </HelpButton></div></div>;

  if (!allowed) return <section className="wa-lines" dir={isAr ? 'rtl' : 'ltr'}><div className="wa-card">{head}
    <p className="wa-card__line">{t('Your role cannot change these settings.', 'دورك لا يسمح بتغيير هذه الإعدادات.')}</p></div></section>;
  if (!data) return <section className="wa-lines" dir={isAr ? 'rtl' : 'ltr'}><div className="wa-card">{head}
    {error ? <><p role="alert" className="wa-banner wa-banner--danger">{error}</p>
      <div><Button tone="secondary" icon={<RefreshCw />} onClick={() => void load()}>{t('Retry', 'إعادة المحاولة')}</Button></div></>
      : <LoadingShapes variant="form" rows={2} label={t('Loading…', 'جارٍ التحميل…')} />}
  </div></section>;

  const edit = () => setSaved(false);
  const add = (id: string) => { if (!id || chosen.includes(id)) return; edit(); setChosen((list) => [...list, id]); };
  const remove = (id: string) => { edit(); setChosen((list) => list.filter((x) => x !== id)); };
  const graceValid = /^\d+$/.test(grace.trim()) && Number(grace) >= 0 && Number(grace) <= 60;
  const save = async () => {
    if (!graceValid) return;
    setBusy(true); setError(''); setSaved(false);
    try {
      show(await api.save(chosen, Number(grace), data.version));
      setSaved(true);
    } catch (e) {
      const m = e instanceof Error ? e.message : String(e);
      setError(/version_mismatch/.test(m) ? t('Someone else changed this. Reload and try again.', 'غيّر شخص آخر هذه الإعدادات. أعد التحميل وحاول مرة أخرى.') : m);
    } finally { setBusy(false); }
  };
  const options = data.people.filter((p) => !chosen.includes(p.id))
    .map((p) => ({ value: p.id, label: (isAr ? p.name_ar || p.name_en : p.name_en || p.name_ar) || p.id, keywords: `${p.name_ar ?? ''} ${p.name_en ?? ''}` }));

  return <section className="wa-lines" dir={isAr ? 'rtl' : 'ltr'}><div className="wa-card">
    {head}
    {error && <p role="alert" className="wa-banner wa-banner--danger">{error}</p>}
    <div className="wa-alerts__cols">
      <div className="wa-alerts__people">
        <p className="wa-alerts__label" id="wa-alerts-people">{t('People told', 'من يُبلَّغ')}</p>
        {chosen.length
          ? <ul className="wa-alerts__chips" aria-labelledby="wa-alerts-people">{chosen.map((id) => <li key={id} className="wa-alerts__chip">
            <span>{nameOf(id)}</span>
            <IconButton label={t(`Remove ${nameOf(id)}`, `إزالة ${nameOf(id)}`)} icon={<X />} disabled={busy} onClick={() => remove(id)} />
          </li>)}</ul>
          : <p className="wa-card__line wa-card__line--warn">{t('Nobody chosen: the Sales supervisor is told.', 'لم تختر أحداً: يُبلَّغ مشرف المبيعات.')}</p>}
        {data.people.length
          ? <SearchPicker label={t('Add a person', 'إضافة شخص')} options={options} value={NONE} noRecent disabled={busy || !options.length}
            valueLabel={options.length ? t('Choose a person', 'اختر شخصاً') : t('Everyone is chosen', 'الكل مختار')} onChange={(id) => add(id)} />
          : <p className="wa-card__line">{t('No active people.', 'لا يوجد أشخاص نشطون.')}</p>}
      </div>
      <div className="wa-alerts__wait">
        <TextField label={t('Wait before telling anyone (minutes)', 'الانتظار قبل إبلاغ أحد (بالدقائق)')} value={grace} inputMode="numeric" dir="ltr"
          disabled={busy} onChange={(v) => { edit(); setGrace(v); }}
          validate={(v) => (/^\d+$/.test(v.trim()) && Number(v) <= 60 ? undefined : t('Enter whole minutes from 0 to 60.', 'أدخل عدد دقائق صحيحاً من 0 إلى 60.'))} />
        <Button tone="secondary" busy={busy} result={saved ? 'saved' : undefined} onResultEnd={() => setSaved(false)}
          disabledReason={graceValid ? undefined : t('Enter whole minutes from 0 to 60.', 'أدخل عدد دقائق صحيحاً من 0 إلى 60.')}
          onClick={() => void save()}>{t('Save', 'حفظ')}</Button>
      </div>
    </div>
  </div></section>;
}
