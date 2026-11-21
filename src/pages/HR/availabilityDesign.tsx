/** HR page controls keep person choices in memory and use the existing noRecent HR choice component. */
import { useContext, useEffect, useId, useRef, useState } from 'react';
import { useAppStore } from '@/stores/appStore';
import { scopeFor, useAccessStore } from '@/lib/access/useAccess';
import { HrApiContext, type HrApi } from '@/lib/hr/api';
import { HR_ERRORS } from '@/lib/hr/errors';
import { refusalCode } from '@/lib/parties/errors';
import { useStandardLanguage } from '@/components/ui/standard/language';
import { UserFacingError } from '@/components/ui/standard/UserFacingError';
import { dateParts } from '@/components/ui/standard/dates';
import { DatePicker } from '@/components/ui/standard/DatePicker';
import type { StandardFormHandle } from '@/components/ui/standard/Field';
import { HrChoice, hrFailureText } from './standard';
export function hrMay(key: string) {
  const state = useAppStore.getState(), access = useAccessStore.getState().me;
  return !!state.authUid && !!access && access.user_id === state.currentUserId && scopeFor(access, 'hr', key) !== 'none';
}
export const hrPageError = hrFailureText;
/** Only an explicit server refusal confirms the transaction did not commit. */
export function confirmedHrRefusal(error: unknown) { const code = refusalCode(error); return Object.prototype.hasOwnProperty.call(HR_ERRORS, code) || ['permission_required', 'not_found', 'forbidden'].includes(code); }
export function useHrPageRead<T>(read: (api: HrApi) => Promise<T>, key: string, ready = true) {
  const api = useContext(HrApiContext), ar = useStandardLanguage() === 'ar', actor = useAppStore((state) => `${state.currentUserId}:${state.authUid ?? ''}`);
  const access = useAccessStore((state) => state.me);
  // A grant change can narrow rows without changing the actor or query. Cached data belongs to that access snapshot.
  const readKey = JSON.stringify([key, access?.user_id, access?.is_owner, access?.workspaces?.filter((workspace) => workspace.kind === 'hr').map((workspace) => [workspace.id, workspace.member, workspace.permissions])]);
  const [data, setData] = useState<T | null>(null), [loading, setLoading] = useState(ready), [error, setError] = useState(''), [attempt, setAttempt] = useState(0), [loadedFor, setLoadedFor] = useState('');
  const ticket = useRef(0), mounted = useRef(true), latest = useRef({ read, actor, ready, key: readKey, ar }); latest.current = { read, actor, ready, key: readKey, ar };
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; ticket.current++; }; }, []);
  const reload = async () => {
    const request = ++ticket.current, start = latest.current;
    if (!mounted.current || !start.ready) { if (mounted.current) { setData(null); setError(''); setLoading(false); } return false; }
    setLoading(true);
    const current = () => mounted.current && ticket.current === request && latest.current.actor === start.actor && latest.current.key === start.key && latest.current.ready;
    try { const result = await start.read(api); if (!current()) return false; setData(result); setLoadedFor(JSON.stringify([start.actor, start.key])); setError(''); return true; }
    catch (reason) { if (current()) { if (/permission|denied|forbidden|42501|\b40[13]\b/i.test(refusalCode(reason) + ' ' + String(reason))) setData(null); setError(hrPageError(reason, latest.current.ar)); setAttempt((value) => value + 1); } return false; }
    finally { if (current()) setLoading(false); }
  };
  useEffect(() => { setData(null); void reload(); return () => { ticket.current++; }; }, [actor, readKey, ready, api]); // eslint-disable-line react-hooks/exhaustive-deps
  return { data: ready && loadedFor === JSON.stringify([actor, readKey]) ? data : null, loading, error, attempt, reload, closeError: () => setError(''), retry: async () => { if (!await reload()) throw new UserFacingError(ar ? 'تعذر تحديث البيانات. حاول مرة أخرى.' : 'The details could not be refreshed. Try again.'); } };
}
export function useHrPageCommand(allowed: () => boolean) {
  const ar = useStandardLanguage() === 'ar', actor = useAppStore((state) => `${state.currentUserId}:${state.authUid ?? ''}`);
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [attempt, setAttempt] = useState(0), [saved, setSaved] = useState(false);
  const mounted = useRef(true), lock = useRef(false), latest = useRef({ allowed, actor, ar }); latest.current = { allowed, actor, ar };
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => { if (!saved) return; const timer = setTimeout(() => setSaved(false), 2000); return () => clearTimeout(timer); }, [saved]);
  const run = async <T,>(work: () => Promise<T>, acknowledged?: (result: T) => void | Promise<unknown>) => {
    const start = actor, current = () => mounted.current && latest.current.actor === start;
    if (lock.current || !current() || !latest.current.allowed()) return false;
    lock.current = true; setBusy(true); setSaved(false);
    try {
      let result: T;
      try { result = await work(); }
      catch (reason) { if (current()) { setError(hrPageError(reason, latest.current.ar)); setAttempt((value) => value + 1); } return false; }
      if (!current()) return true;
      setError(''); setSaved(true); await acknowledged?.(result); return true;
    } finally { lock.current = false; if (current()) setBusy(false); }
  };
  return { busy, error, attempt, saved, run, closeError: () => setError('') };
}
export async function hrRetry(work: () => Promise<boolean>) { if (!await work()) throw new Error('hr_retry_refused'); }
function useRequired(form: StandardFormHandle, label: string, value: string, required?: boolean, disabled?: boolean, validate?: () => string | undefined) {
  const id = useId(), box = useRef<HTMLDivElement>(null), ar = useStandardLanguage() === 'ar', [error, setError] = useState<string>();
  const latest = useRef({ label, value, required, disabled, ar, validate }); latest.current = { label, value, required, disabled, ar, validate };
  useEffect(() => form.context.register(id, { check: () => { const field = latest.current, message = field.disabled ? undefined : field.validate?.() ?? (field.required && !field.value.trim() ? field.ar ? `اختر ${field.label}.` : `Choose ${field.label}.` : undefined); setError(message); return message; }, focus: () => box.current?.querySelector<HTMLElement>('button:not(:disabled),input:not(:disabled)')?.focus() }), [form, id]);
  useEffect(() => setError(undefined), [value]);
  return { box, error };
}
export function HrChoiceField({ form, label, value, options: given, onChange, required, disabled }: { form: StandardFormHandle; label: string; value: string; options: Array<{ value: string; label: string; disabled?: boolean }>; onChange: (value: string) => void; required?: boolean; disabled?: boolean }) {
  const ar = useStandardLanguage() === 'ar';
  const validation = useRequired(form, label, value, required, disabled, () => value && !given.some((option) => option.value === value && !option.disabled) ? ar ? 'اختر خياراً متاحاً، أو امسح الاختيار الاختياري.' : 'Choose an available option, or clear the optional selection.' : undefined);
  const options = value && !given.some((option) => option.value === value) ? [...given, { value, label: ar ? 'الاختيار الحالي غير متاح' : 'Current selection unavailable', disabled: true }] : given;
  return <div ref={validation.box}><HrChoice label={label} value={value} options={options} onChange={onChange} disabled={disabled} />{validation.error && <p role="alert" className="hr-availability__field-error">{validation.error}</p>}</div>;
}
export function HrCalendarField({ form, label, value, onChange, required, disabled, min, max }: { form: StandardFormHandle; label: string; value: string; onChange: (value: string) => void; required?: boolean; disabled?: boolean; min?: string; max?: string }) {
  const ar = useStandardLanguage() === 'ar', validation = useRequired(form, label, value, required, disabled, () => { if (!value) return undefined; try { dateParts(value); } catch { return ar ? 'اختر تاريخاً صحيحاً.' : 'Choose a valid date.'; } return (min && value < min || max && value > max) ? ar ? 'اختر تاريخاً ضمن المدة المتاحة.' : 'Choose a date within the available range.' : undefined; });
  return <div ref={validation.box}><DatePicker label={label} value={value} onChange={onChange} disabled={disabled} min={min} max={max} allowPast past={false} optional={!required} clearable={!required} />{validation.error && <p role="alert" className="hr-availability__field-error">{validation.error}</p>}</div>;
}

export interface HrIntent { key: string; allowed: () => boolean; work: () => Promise<unknown>; after?: () => void | Promise<void> }
/** Successful commands stay acknowledged when a later read fails; the caller owns its record/version/intent key. */
export function useHrIntent() {
  const acknowledged = useRef(new Set<string>()), permission = useRef<() => boolean>(() => false);
  const command = useHrPageCommand(() => permission.current());
  const run = async (intent: HrIntent) => {
    if (acknowledged.current.has(intent.key)) return true;
    if (!intent.allowed()) return false;
    permission.current = intent.allowed;
    return command.run(intent.work, async () => { acknowledged.current.add(intent.key); await intent.after?.(); });
  };
  return { ...command, run, acknowledged: (key: string) => acknowledged.current.has(key) };
}
