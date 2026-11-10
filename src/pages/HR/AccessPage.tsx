/**
 * HR → «طلبات الدخول»: for Team & Access (Technical's users.invite). A joiner who needs a sign-in
 * or a leaver who must lose one reaches them as a request (handoff hr_access) carrying the
 * employee number, the workspace asked for and the date, never salary or terms. They create or
 * remove the sign-in in Settings → Team, then record here that it is done, or refuse it with a
 * reason. Whoever sent a request does not answer it. HR's checklist item waits for the answer.
 */
import { useContext, useState } from 'react';
import { Check } from 'lucide-react';
import { HANDOFF_STATUS_WORDS } from '@/lib/handoffs/api';
import { HrApiContext, type AccessRequest } from '@/lib/hr/api';
import { ACCESS_ACTION, WORKSPACE_NAMES, word, type Words } from '@/lib/hr/labels';
import { dayText, momentText } from '@/lib/hr/format';
import { Code, Empty, Heading, Loading, Note, Pill, Quote, ReasonForm, Refusal, personName, text, useHrLoad, useIsAr, useT } from './parts';

export default function AccessPage() {
  const t = useT();
  const [all, setAll] = useState(false);
  const { data, error, loading, reload } = useHrLoad((a) => a.accessRequests(all ? null : ['open', 'accepted']), [all]);
  return <section className="space-y-4" aria-label={t('طلبات الدخول', 'Access requests')}>
    <Heading title={t('طلبات الدخول', 'Access requests')} text={t('طلبات الموارد البشرية لإنشاء حساب دخول لموظف منضم أو إيقافه لموظف مغادر.',
      'HR\'s requests to create a sign-in for a joiner or remove one for a leaver.')} onReload={() => void reload()} loading={loading}>
      <label className="flex items-center gap-1 text-xs"><input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} />{t('مع المغلقة', 'Include closed')}</label>
    </Heading>
    <Note>{t('أنشئ الحساب أو أوقفه من الإعدادات ← الفريق، ثم سجّل هنا أنه تم. لا يمنح ربط الحساب بسجل الموظف أي صلاحية.',
      'Create or remove the sign-in in Settings → Team, then record here that it is done. Linking the sign-in to the employee record grants nothing.')}</Note>
    <Refusal text={error} />
    {!data && !error && <Loading />}
    {data && data.length === 0 && <Empty text={t('لا طلبات تنتظر.', 'No requests waiting.')} />}
    <ul className="grid gap-2">{data?.map((r) => <AccessRow key={r.id} r={r} onChanged={() => void reload()} />)}</ul>

  </section>;
}

function AccessRow({ r, onChanged }: { r: AccessRequest; onChanged: () => void }) {
  const t = useT();
  const isAr = useIsAr();
  const api = useContext(HrApiContext);
  const [mode, setMode] = useState<'done' | 'refused' | null>(null);
  const p = r.payload as Record<string, string | null>;
  return <li className="min-w-0 space-y-1 rounded-xl border border-[#e3ccb866] bg-white p-3 text-sm">
    <div className="flex flex-wrap items-center gap-2">
      <strong className="text-[#6B4226]">{word(ACCESS_ACTION, String(p.action), isAr)}</strong>
      <span>{r.employee ? personName(r.employee, isAr) : '—'} · <Code>{text(p.employee_number)}</Code></span>
      <Pill tone={r.status === 'answered' ? 'good' : r.status === 'refused' ? 'bad' : 'warn'} text={word(HANDOFF_STATUS_WORDS as unknown as Words, r.status, isAr)} />
    </div>
    <p className="text-xs text-charcoal/70">{[p.workspace_kind ? `${t('مساحة العمل', 'Workspace')}: ${word(WORKSPACE_NAMES, p.workspace_kind, isAr)}` : '',
      p.date ? `${t('التاريخ', 'Date')}: ${dayText(p.date, isAr)}` : '', `${t('أرسلها', 'Sent by')} ${personName(r.opened_by as never, isAr)} · ${momentText(r.opened_at, isAr)}`,
      r.sign_in ? `${t('الحساب المربوط', 'Linked sign-in')}: ${personName(r.sign_in, isAr)}` : ''].filter(Boolean).join(' · ')}</p>
    {r.reason && <p className="text-xs text-charcoal/70"><Quote>{r.reason}</Quote></p>}
    {r.can.answer && r.status !== 'answered' && <div className="flex flex-wrap gap-2">
      <button type="button" className="app-secondary" onClick={() => setMode('done')}><Check size={13} />{t('تم', 'Done')}</button>
      <button type="button" className="app-secondary" onClick={() => setMode('refused')}>{t('رفض', 'Refuse')}</button>
    </div>}
    {!r.can.answer && ['open', 'accepted'].includes(r.status) && <p className="text-[11px] text-charcoal/60">{t('يجيب عنه زميل في الفريق والصلاحيات غير من أرسله.', 'A colleague in Team & Access other than its sender answers it.')}</p>}
    {mode === 'done' && <ReasonForm optional label={t('ملاحظة (اختيارية)', 'Note (optional)')} action={t('تسجيل أنه تم', 'Record it is done')} onClose={() => setMode(null)}
      onSubmit={async (n) => { await api.accessAnswer(r.id, 'done', n || null); setMode(null); onChanged(); }} />}
    {mode === 'refused' && <ReasonForm label={t('سبب الرفض', 'Why is it refused?')} action={t('رفض', 'Refuse')} onClose={() => setMode(null)}
      onSubmit={async (n) => { await api.accessAnswer(r.id, 'refused', n); setMode(null); onChanged(); }} />}
  </li>;
}
