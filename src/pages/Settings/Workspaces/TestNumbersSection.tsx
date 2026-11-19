/**
 * Settings → Workspaces → Sales → Test numbers. A task for a client on one of
 * these numbers is born cancelled, and the number is left out of every
 * dashboard. Saves go through app_task_exclusions_save, which re-checks the
 * permission.
 */
import { useCallback, useEffect, useState } from 'react';
import { Plus, RefreshCw, Trash2 } from 'lucide-react';
import { scopeRank } from '@/lib/access/types';
import { testNumbersApi, type TestNumbers, type TestNumbersApi } from '@/lib/testNumbers/client';
import { Button, Empty, Field, Panel, inputClass, useIsAr, type SectionProps } from './ui';

export default function TestNumbersSection({ config, api = testNumbersApi }: SectionProps & { api?: TestNumbersApi }) {
  const isAr = useIsAr();
  const canSettings = scopeRank(config.my_permissions['workspace.settings.manage']) > 0;
  const [data, setData] = useState<TestNumbers | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [newPhone, setNewPhone] = useState('');
  const [newLabel, setNewLabel] = useState('');
  const t = (en: string, ar: string) => (isAr ? ar : en);

  const load = useCallback(async () => {
    setError('');
    try { setData(await api.load(config.workspace.id)); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  }, [api, config.workspace.id]);
  useEffect(() => { void load(); }, [load]);

  const change = async (action: 'add' | 'remove', phone: string, label?: string) => {
    setBusy(true); setError(''); setNotice('');
    try {
      const d = await api.save(config.workspace.id, action, phone, label);
      setData(d);
      if (action === 'add') { setNewPhone(''); setNewLabel(''); }
      setNotice(action === 'add' ? t(`Added. ${d.cancelled} open task(s) cancelled.`, `أُضيف. أُلغيت ${d.cancelled} مهمة مفتوحة.`) : t('Removed.', 'أُزيل.'));
    } catch (e) {
      const m = e instanceof Error ? e.message : String(e);
      setError(/invalid_phone/.test(m) ? t('Enter a valid phone number.', 'اكتب رقم جوال صحيحاً.') : m);
    } finally { setBusy(false); }
  };

  if (!data) return <div className="text-sm text-(--standard-earth)">
    {error ? <><p role="alert" className="text-(--standard-danger) mb-2">{error}</p><Button tone="secondary" onClick={() => void load()}><RefreshCw size={15} />{t('Retry', 'إعادة المحاولة')}</Button></>
      : t('Loading…', 'جارٍ التحميل…')}
  </div>;

  return <div>
    {error && <p role="alert" className="text-sm bg-(--standard-danger-surface) border border-(--standard-danger) text-(--standard-danger) rounded-xl px-4 py-3 mb-4">{error}</p>}
    {notice && !error && <p role="status" className="text-sm text-(--standard-earth) mb-4">{notice}</p>}
    <Panel title={t('Test numbers — never get tasks', 'أرقام الاختبار — لا تُنشأ لها مهام')}
      hint={t('Staff who test the phones or WhatsApp from their own numbers. A task for a client on one of these numbers is born cancelled and never notifies anyone, and the number is left out of every dashboard. Adding a number cancels its open tasks.',
        'أرقام الموظفين الذين يجربون الاتصال أو واتساب من أرقامهم. أي مهمة لعميل على أحد هذه الأرقام تُنشأ ملغاة ولا يُنبَّه بها أحد، ولا يُحسب الرقم في أي لوحة. إضافة رقم تلغي مهامه المفتوحة.')}>
      {!data.test_numbers.length ? <Empty>{t('No test numbers.', 'لا أرقام اختبار.')}</Empty> : (
        <ul className="divide-y divide-sand/30 mb-3">{data.test_numbers.map((x) => <li key={x.phone} className="flex items-center justify-between gap-3 py-2 text-sm">
          <span><b className="tabular-nums" dir="ltr">{x.phone.replace(/^966/, '0')}</b>{x.label && <span className="text-(--standard-earth)"> · {x.label}</span>}</span>
          {canSettings && <Button tone="danger" disabled={busy} label={t('Remove', 'إزالة')} onClick={() => void change('remove', x.phone)}><Trash2 size={15} /></Button>}
        </li>)}</ul>
      )}
      {canSettings && <div className="flex flex-wrap items-end gap-2">
        <Field label={t('Phone', 'رقم الجوال')}><input dir="ltr" inputMode="tel" className={`${inputClass} w-44`} value={newPhone} placeholder="05XXXXXXXX" onChange={(ev) => setNewPhone(ev.target.value)} /></Field>
        <Field label={t('Who (optional)', 'لمن (اختياري)')}><input className={`${inputClass} w-56`} value={newLabel} onChange={(ev) => setNewLabel(ev.target.value)} /></Field>
        <Button disabled={busy || !newPhone.trim()} onClick={() => void change('add', newPhone, newLabel)}><Plus size={15} />{t('Add', 'إضافة')}</Button>
      </div>}
    </Panel>
  </div>;
}
