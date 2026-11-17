/**
 * Technical settings: who is told when a WhatsApp line drops (connections.alerts.manage),
 * and how long a drop may last before anyone is told. The database checks the permission
 * and every value. Details: docs/whatsapp/line-alerts.md.
 */
import { useCallback, useEffect, useState } from 'react';
import { RefreshCw, Save } from 'lucide-react';
import { useAppStore } from '@/stores/appStore';
import { useHas } from '@/lib/access/useAccess';
import { lineAlertsApi, type LineAlertSettings, type LineAlertsApi } from '@/lib/whatsappLine/client';
import { Button, Empty, Field, Panel, inputClass } from '@/pages/Settings/Workspaces/ui';

export default function WhatsAppLineAlertsPanel({ api = lineAlertsApi }: { api?: LineAlertsApi }) {
  const isAr = useAppStore((s) => s.language === 'ar');
  const allowed = useHas('technical', 'connections.alerts.manage');
  const t = (en: string, ar: string) => (isAr ? ar : en);
  const [data, setData] = useState<LineAlertSettings | null>(null);
  const [chosen, setChosen] = useState<string[]>([]);
  const [grace, setGrace] = useState('3');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  const show = (s: LineAlertSettings) => { setData(s); setChosen(s.recipient_user_ids); setGrace(String(s.grace_minutes)); };
  const load = useCallback(async () => {
    setError('');
    try { show(await api.load()); } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  }, [api]);
  useEffect(() => { if (allowed) void load(); }, [allowed, load]);

  if (!allowed) return <p className="text-sm text-charcoal/60">{t('Your role cannot change these settings.', 'دورك لا يسمح بتغيير هذه الإعدادات.')}</p>;
  if (!data) return <div className="text-sm text-charcoal/50">
    {error ? <><p role="alert" className="text-red-700 mb-2">{error}</p><Button tone="secondary" onClick={() => void load()}><RefreshCw size={15} />{t('Retry', 'إعادة المحاولة')}</Button></>
      : <p role="status">{t('Loading…', 'جارٍ التحميل…')}</p>}
  </div>;

  const toggle = (id: string, on: boolean) => { setNotice(''); setChosen((list) => (on ? [...list, id] : list.filter((x) => x !== id))); };
  const save = async () => {
    setBusy(true); setError(''); setNotice('');
    try {
      show(await api.save(chosen, Number(grace), data.version));
      setNotice(t('Saved.', 'تم الحفظ.'));
    } catch (e) {
      const m = e instanceof Error ? e.message : String(e);
      setError(/version_mismatch/.test(m) ? t('Someone else changed this. Reload and try again.', 'غيّر شخص آخر هذه الإعدادات. أعد التحميل وحاول مرة أخرى.') : m);
    } finally { setBusy(false); }
  };

  return <div dir={isAr ? 'rtl' : 'ltr'}>
    {error && <p role="alert" className="text-sm bg-red-50 border border-red-200 text-red-700 rounded-xl px-4 py-3 mb-4">{error}</p>}
    {notice && !error && <p role="status" className="text-sm text-copper mb-4">{notice}</p>}
    <Panel title={t('Who is told when a WhatsApp line drops', 'من يُبلَّغ عند انقطاع خط واتساب')}
      hint={t('Each person gets one in-app notification per outage, and it stays open until the line is back. It never goes over WhatsApp. With nobody chosen, it goes to the Sales supervisor.',
        'يصل كل شخص تنبيه واحد داخل التطبيق لكل انقطاع، ويبقى مفتوحاً حتى يعود الخط. لا يُرسل عبر واتساب أبداً. إن لم تختر أحداً يصل إلى مشرف المبيعات.')}>
      {!data.people.length ? <Empty>{t('No active people.', 'لا يوجد أشخاص نشطون.')}</Empty> : (
        <ul className="grid sm:grid-cols-2 gap-x-4 gap-y-2 mb-4">{data.people.map((p) => <li key={p.id}>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" disabled={busy} checked={chosen.includes(p.id)} onChange={(e) => toggle(p.id, e.target.checked)} />
            {isAr ? p.name_ar || p.name_en : p.name_en || p.name_ar}
          </label>
        </li>)}</ul>
      )}
      <div className="max-w-xs mb-4">
        <Field label={t('Wait before telling anyone (minutes)', 'الانتظار قبل إبلاغ أحد (بالدقائق)')}>
          <input type="number" min={0} max={60} className={inputClass} disabled={busy} value={grace} onChange={(e) => { setNotice(''); setGrace(e.target.value); }} />
        </Field>
        <p className="text-xs text-charcoal/50 mt-1">{t('A restart takes moments, so a short wait keeps it silent. Automated messages stop at once either way.', 'إعادة التشغيل تستغرق لحظات، والانتظار القصير يمنع تنبيهاً بلا داعٍ. الرسائل الآلية تتوقف فوراً في كل الأحوال.')}</p>
      </div>
      <Button tone="secondary" disabled={busy} onClick={() => void save()}><Save size={15} />{t('Save', 'حفظ')}</Button>
    </Panel>
  </div>;
}
