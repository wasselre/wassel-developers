import { useEffect, useRef, useState } from 'react';
import { Copy } from 'lucide-react';
import { Button } from '@/components/ui/standard/Button';
import { ConfirmAction } from '@/components/ui/standard/ConfirmAction';
import { UserFacingError } from '@/components/ui/standard/UserFacingError';
import { useHas } from '@/lib/access/useAccess';
import { serviceOn } from '@/lib/services';
import { supabase } from '@/lib/supabase';

// Deleting everything the company stores for one connected account (docs/marketing/providers/meta-data-deletion.md §6).

export type EraseResult =
  | { kind: 'erased'; code: string }
  | { kind: 'gone' }
  | { kind: 'refused'; status: number; reason?: string; campaigns?: string[] };

export async function eraseConnectionData(id: string): Promise<EraseResult> {
  if (!supabase) throw new Error('backend_unavailable');
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) throw new Error('sign_in_required');
  const response = await fetch('/api/connect/erase', {
    method: 'POST',
    headers: { Authorization: `Bearer ${session.access_token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ id }),
    signal: AbortSignal.timeout(25_000),
  });
  const result = await response.json().catch(() => ({})) as { confirmation_code?: unknown; reason?: unknown; campaigns?: unknown };
  if (response.ok && typeof result.confirmation_code === 'string') return { kind: 'erased', code: result.confirmation_code };
  if (response.status === 404) return { kind: 'gone' };
  return {
    kind: 'refused',
    status: response.status,
    reason: typeof result.reason === 'string' ? result.reason : undefined,
    campaigns: Array.isArray(result.campaigns) ? result.campaigns.filter((item): item is string => typeof item === 'string') : undefined,
  };
}

export function groupedCode(code: string): string {
  return code.match(/.{1,4}/g)?.join(' ') ?? code;
}

interface Props {
  connection: { id: string; display_name: string };
  /** The accounts found under this one (an Instagram account under its Page): erased with it. */
  accountsUnder?: readonly { display_name: string }[];
  ar: boolean;
  disabled?: boolean;
  /** Why the button cannot be used now (W7); shown under it. */
  disabledReason?: string;
  /** The data is gone: show the code (EraseConnectionNotice) and reload the list. */
  onErased: (code: string) => void;
  /** The account was already gone: say so and reload the list. */
  onGone: () => void;
}

function refusalText(result: Extract<EraseResult, { kind: 'refused' }>, ar: boolean): string {
  const text = (arabic: string, english: string) => ar ? arabic : english;
  if (result.status === 403) {
    return text(
      'لا تملك صلاحية «حذف كل البيانات المحفوظة لحساب متصل». يمنحها مالك النظام أو من يدير أدوار مساحة التسويق من إعدادات الأدوار. لم يُحذف شيء.',
      'You do not have the “Delete all stored data for a connected account” permission. The system owner, or whoever manages the Marketing workspace roles, can give it in Roles settings. Nothing was deleted.',
    );
  }
  if (result.reason === 'wassel_managed') {
    return text('هذا الحساب تديره وصل، فلا يُحذف من هنا. تواصل مع فريق وصل. لم يُحذف شيء.', 'Wassel manages this account, so it cannot be deleted here. Contact the Wassel team. Nothing was deleted.');
  }
  if (result.reason === 'running_campaigns') {
    const list = (result.campaigns ?? []).join('، ');
    return text(
      `حملات على هذا الحساب ما زالت تعمل أو لم تُسوَّ بعد: ${list}. أوقفها وانتظر تسويتها، ثم احذف البيانات. لم يُحذف شيء.`,
      `Campaigns on this account are still running or not yet settled: ${(result.campaigns ?? []).join(', ')}. Stop them and wait for settlement, then delete the data. Nothing was deleted.`,
    );
  }
  return text('لم يتأكد حذف أي شيء بعد. استخدم الزر الأحمر لإعادة المحاولة.', 'Nothing is confirmed deleted yet. Use the red button to try again.');
}

/**
 * A button and its typed confirmation for one connection. Shown only to people with
 * marketing.connections_erase, and only while /api/connect/erase is served.
 */
export default function EraseConnectionData({ connection, accountsUnder = [], ar, disabled = false, disabledReason, onErased, onGone }: Props) {
  const text = (arabic: string, english: string) => ar ? arabic : english;
  const allowed = useHas('marketing', 'marketing.connections_erase');
  const [open, setOpen] = useState(false);
  if (!allowed || !serviceOn('/api/connect/erase')) return null;

  const names = accountsUnder.map(account => account.display_name);
  const consequence = [
    text(
      `سيُحذف من مساحة الشركة كل ما حُفظ للحساب «${connection.display_name}»: رمز الوصول وسجل الحساب.`,
      `Everything the company stores for “${connection.display_name}” will be deleted: its access token and its account record.`,
    ),
    names.length ? text(`ويُحذف معه: ${names.join('، ')}.`, `Deleted with it: ${names.join(', ')}.`) : '',
    text(
      'يتوقف النشر والإعلانات من هذا الحساب. لا يمكن التراجع، ولا يُحذف الحساب لدى المنصة. تبقى سجلات الإنفاق والفواتير.',
      'Publishing and ads from this account stop. This cannot be undone, and the platform account itself is not deleted. Spend and billing records stay.',
    ),
  ].filter(Boolean).join(' ');

  async function confirm() {
    let result: EraseResult;
    try {
      result = await eraseConnectionData(connection.id);
    } catch {
      throw new UserFacingError(text('لم يتأكد حذف أي شيء بعد. استخدم الزر الأحمر لإعادة المحاولة.', 'Nothing is confirmed deleted yet. Use the red button to try again.'));
    }
    if (result.kind === 'erased') return onErased(result.code);
    if (result.kind === 'gone') return onGone();
    throw new UserFacingError(refusalText(result, ar));
  }

  return <>
    <Button type="button" tone="quiet" disabledReason={disabled ? (disabledReason ?? text('انتظر حتى ينتهي الإجراء الجاري.', 'Wait for the current action to finish.')) : undefined} onClick={() => setOpen(true)}>
      {text('حذف البيانات المحفوظة', 'Delete stored data')}
    </Button>
    <ConfirmAction
      open={open}
      onClose={() => setOpen(false)}
      title={text('حذف كل البيانات المحفوظة لهذا الحساب؟', 'Delete all stored data for this account?')}
      consequence={consequence}
      actionLabel={text('حذف البيانات', 'Delete data')}
      typeToConfirm={connection.display_name}
      onConfirm={confirm}
    />
  </>;
}

/** The lasting message after an erase: what happened and the confirmation code, which can be copied. */
export function EraseConnectionNotice({ code, name, ar, onClose }: { code: string; /** The erased account, as it was named. */ name?: string; ar: boolean; onClose: () => void }) {
  const text = (arabic: string, english: string) => ar ? arabic : english;
  const [copied, setCopied] = useState(false);
  // The dialog and its row are gone after the reload: move focus here so the code is found and read (UI-1).
  // After a tick, because the closing dialog first returns focus to its opener in a timeout of its own (Overlay).
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    setCopied(false);
    const timer = setTimeout(() => {
      box.current?.focus();
      box.current?.scrollIntoView?.({ block: 'nearest' });
    }, 0);
    return () => clearTimeout(timer);
  }, [code]);
  async function copy() {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }
  return <div ref={box} tabIndex={-1} className="rounded-xl bg-[#E2ECDF] p-4 text-base text-[#2F5634] outline-none focus-visible:ring-2 focus-visible:ring-[#2F5634]" role="status">
    <p>{name
      ? <>{text('حُذفت كل البيانات المحفوظة للحساب «', 'All stored data for “')}<bdi>{name}</bdi>{text('» من مساحة الشركة. احتفظ برمز التأكيد:', '” was deleted from the company workspace. Keep the confirmation code:')}</>
      : text('حُذفت كل البيانات المحفوظة لهذا الحساب من مساحة الشركة. احتفظ برمز التأكيد:', 'All stored data for this account was deleted from the company workspace. Keep the confirmation code:')}</p>
    <p className="mt-2 font-bold"><bdi dir="ltr" className="font-mono">{groupedCode(code)}</bdi></p>
    <div className="mt-3 flex flex-wrap gap-2">
      <Button type="button" tone="secondary" onClick={() => void copy()}>
        <Copy size={18} aria-hidden="true" />{copied ? text('نُسخ الرمز', 'Code copied') : text('نسخ الرمز', 'Copy code')}
      </Button>
      <Button type="button" tone="quiet" onClick={onClose}>{text('إغلاق', 'Close')}</Button>
    </div>
  </div>;
}

/** What to say when the account was already gone. */
export function eraseGoneText(ar: boolean): string {
  return ar
    ? 'لم تعد بيانات هذا الحساب محفوظة؛ ربما حُذفت من قبل. حُدّثت القائمة.'
    : 'This account’s data is no longer stored; it may already have been deleted. The list was refreshed.';
}
