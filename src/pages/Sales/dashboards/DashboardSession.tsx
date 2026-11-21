import { createContext, useContext, useMemo, useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/standard/Button';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { NoAccessState } from '@/components/ui/standard/States';
import { UserFacingError } from '@/components/ui/standard/UserFacingError';
import { useAppStore } from '@/stores/appStore';
import { CATALOG } from '@/lib/dashboards/catalog';
import type { Dashboard, DashboardsApi } from '@/lib/dashboards/client';
import { dashboardAuthoritySnapshot, dashboardPrivateLifetime, dashboardPrivateValue, dashboardReadDenied, dashboardSessionCurrent, retireDashboardPrivate, useDashboardAuthority, useDashboardPrivate } from './dashboardPrivate';

type WriteMethod = 'save' | 'remove' | 'pin' | 'pinOrder';
interface Outcome {
  method: WriteMethod;
  args: unknown[];
  phase: 'writing' | 'unknown' | 'refused';
  checked?: { list: Dashboard[]; pins: string[] };
}
interface Session {
  api: DashboardsApi;
  outcome: Outcome | null;
  check: (adopt?: boolean) => Promise<void>;
  busy: boolean;
  blocked: boolean;
}
const SessionContext = createContext<Session | null>(null);
const OUTCOME_KEY = 'dashboard-unresolved-write';
const WRITES: readonly string[] = ['save', 'remove', 'pin', 'pinOrder'];
const refused = (error: unknown) => /permission_required|sign_in_required|forbidden|42501|WS403|WS422|invalid_|bad_|not_owner/.test(String(error));

/** All mutations still use the original API. A missing response permits pure readback, never an automatic replay. */
export function DashboardSession({ api: original, children }: { api: DashboardsApi; children: (api: DashboardsApi, revision: number) => ReactNode }) {
  const language = useAppStore((state) => state.language), ar = language === 'ar', scope = useDashboardAuthority(), lifetime = dashboardPrivateLifetime();
  const [outcome, setOutcome] = useDashboardPrivate<Outcome | null>(OUTCOME_KEY, () => null);
  const [lost, setLost] = useState(false);
  const [reading, setReading] = useState(false), [failure, setFailure] = useState(0), [revision, setRevision] = useState(0);
  const current = () => dashboardAuthoritySnapshot() === scope && dashboardPrivateLifetime() === lifetime && dashboardSessionCurrent();
  const retire = () => { retireDashboardPrivate(); setLost(true); };
  const api = useMemo(() => new Proxy(original, {
    get(target, property) {
      const method = property as keyof DashboardsApi, fn = target[method];
      if (typeof fn !== 'function') return fn;
      if (!WRITES.includes(String(method))) return async (...args: unknown[]) => {
        if (!current()) throw new UserFacingError(ar ? 'لم يعد هذا التقرير متاحاً لهذا الحساب.' : 'This report is no longer available for this account.');
        let result: unknown;
        try { result = await (fn as (...args: unknown[]) => Promise<unknown>)(...args); }
        catch (error) { if (current() && dashboardReadDenied(error)) retire(); throw error; }
        if (!current()) throw new UserFacingError(ar ? 'تغيّر سياق الحساب. افتح التقرير مجدداً.' : 'The account context changed. Open the report again.');
        return result;
      };
      return async (...args: unknown[]) => {
        if (!current()) throw new UserFacingError(ar ? 'لم يعد هذا التغيير متاحاً.' : 'This change is no longer available.');
        const pending = dashboardPrivateValue<Outcome | null>(OUTCOME_KEY);
        if (pending && pending.phase !== 'refused') throw new UserFacingError(ar ? 'تحقّق من نتيجة التغيير السابق أولاً.' : 'Check the previous change first.');
        const intent: Outcome = { method: method as WriteMethod, args, phase: 'writing' };
        setOutcome(intent);
        try {
          const result = await (fn as (...args: unknown[]) => Promise<unknown>)(...args);
          if (!current()) throw new UserFacingError(ar ? 'تغيّر سياق الحساب.' : 'The account context changed.');
          setOutcome(null);
          return result;
        } catch (error) {
          if (!current()) throw error;
          if (dashboardReadDenied(error)) retire();
          else setOutcome({ ...intent, phase: refused(error) ? 'refused' : 'unknown' });
          throw new UserFacingError(refused(error)
            ? ar ? 'لم يُطبّق التغيير. راجع القيم والصلاحية ثم أعد المحاولة.' : 'The change was not applied. Review the values and access, then try again.'
            : ar ? 'نتيجة التغيير غير مؤكدة. تحقّق من القيم الحالية؛ لن نعيد إرساله.' : 'The result is unconfirmed. Check the current values; the change will not be sent again.');
        }
      };
    },
  }) as DashboardsApi, [original, scope, lifetime, ar]);
  const check = async (adopt = false) => {
    if (!current() || reading || (adopt && outcome?.phase === 'writing')) return;
    setReading(true);
    try {
      const [list, pins] = await Promise.all([original.list(), original.pins()]);
      if (!current()) return;
      setFailure(0);
      if (adopt) { retireDashboardPrivate(); setRevision((value) => value + 1); }
      else if (outcome) setOutcome({ ...outcome, checked: { list, pins } });
    } catch (error) {
      if (current()) { if (dashboardReadDenied(error)) retire(); else setFailure((value) => value + 1); }
      throw error;
    } finally { setReading(false); }
  };
  const value = { api, outcome, check, busy: reading, blocked: outcome?.phase === 'writing' || outcome?.phase === 'unknown' };
  return <SessionContext.Provider value={value}>
    {lost ? <NoAccessState /> : <>
      {failure > 0 && <FailureBanner message={ar ? 'تعذرت قراءة النتيجة. أعد المحاولة لتحديثها.' : 'The result could not be loaded. Try again to reload it.'} attempt={failure} placement="in-place" onRetry={() => check()} />}
      {children(api, revision)}
    </>}
  </SessionContext.Provider>;
}

/** Include in the page and in its current-page editors so the pending result remains reachable after closing one. */
export function DashboardOutcome() {
  const session = useContext(SessionContext), ar = useAppStore((state) => state.language) === 'ar';
  if (!session?.outcome) return null;
  const { outcome } = session;
  const saved = outcome.method === 'save' ? outcome.args[0] as Dashboard : null;
  const id = saved?.id ?? (outcome.method === 'remove' ? String(outcome.args[0]) : null);
  const row = id ? outcome.checked?.list.find((item) => item.id === id) : null;
  const pin = outcome.method === 'pin' ? String(outcome.args[0]) : null;
  const title = (item: string) => item.startsWith('std:') ? CATALOG.find((entry) => entry.id === item.slice(4))?.[ar ? 'ar' : 'en'] : outcome.checked?.list.find((entry) => entry.id === item.slice(5))?.name;
  if (outcome.phase === 'writing') return <p role="status">{ar ? 'جارٍ انتظار نتيجة التغيير…' : 'Waiting for the change result…'}</p>;
  return <section className="dashboard-outcome" aria-label={ar ? 'نتيجة التغيير' : 'Change result'}>
    <p>{session.outcome.phase === 'unknown'
      ? ar ? 'نتيجة التغيير غير مؤكدة. القراءة تعرض الحالة الحالية دون تأكيد المحاولة السابقة.' : 'The change result is unconfirmed. A read shows the current state without confirming the previous attempt.'
      : ar ? 'لم يُطبّق التغيير. يمكنك إعادة قراءة البيانات دون إرسال التغيير.' : 'The change was not applied. You can reload the data without sending the change.'}</p>
    <Button tone="secondary" busy={session.busy} onClick={() => session.check()}>{ar ? 'تحقّق من النتيجة' : 'Check result'}</Button>
    {session.outcome.checked && <>
      {id && <p>{row ? `${row.name} · ${row.cards.length} ${ar ? 'بطاقة' : 'cards'} · ${row.shared ? ar ? 'مشتركة' : 'Shared' : ar ? 'خاصة' : 'Private'}` : ar ? 'اللوحة غير موجودة في القائمة الحالية. هذا لا يؤكد نتيجة المحاولة السابقة.' : 'The dashboard is absent from the current list. This does not confirm the previous attempt’s result.'}</p>}
      {pin && <p>{title(pin) ?? (ar ? 'اللوحة' : 'Dashboard')} · {outcome.checked?.pins.includes(pin) ? ar ? 'في لوحاتي حالياً' : 'Currently in my dashboards' : ar ? 'ليست في لوحاتي حالياً' : 'Currently outside my dashboards'}</p>}
      {outcome.method === 'pinOrder' && <ol>{outcome.checked?.pins.map((item, index) => <li key={item}><bdi>{index + 1}</bdi> · {title(item) ?? (ar ? 'لوحة غير متاحة' : 'Unavailable dashboard')}</li>)}</ol>}
      <p>{ar ? 'استخدام البيانات الحالية يستبدل مسودات هذه اللوحات غير المحفوظة.' : 'Using current data replaces the unsaved drafts for these dashboards.'}</p>
      <p>{ar ? 'استخدام البيانات الحالية يعيد فتح اللوحات من النسخة المقروءة، ولا يؤكد حفظ المحاولة السابقة.' : 'Using current data reopens the dashboards from the read copy; it does not confirm the previous attempt was saved.'}</p>
      <Button tone="secondary" busy={session.busy} onClick={() => session.check(true)}>{ar ? 'استخدام البيانات الحالية' : 'Use current data'}</Button>
    </>}
  </section>;
}

export const useDashboardSession = () => useContext(SessionContext);
