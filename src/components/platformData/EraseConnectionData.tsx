import { useState } from 'react';
import Button from '@/components/ui/Button';
import ConfirmModal from '@/components/ui/ConfirmModal';
import { useHas } from '@/lib/access/useAccess';
import { serviceOn } from '@/lib/services';
import { supabase } from '@/lib/supabase';

/** Deletes everything the company stores for one connected account (docs/marketing/providers/meta-data-deletion.md §6). */
export async function eraseConnectionData(id: string): Promise<string> {
  if (!supabase) throw new Error('backend_unavailable');
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) throw new Error('sign_in_required');
  const response = await fetch('/api/connect/erase', {
    method: 'POST',
    headers: { Authorization: `Bearer ${session.access_token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ id }),
    signal: AbortSignal.timeout(25_000),
  });
  const result = await response.json().catch(() => ({})) as { confirmation_code?: unknown };
  if (!response.ok || typeof result.confirmation_code !== 'string') throw new Error('erase_failed');
  return result.confirmation_code;
}

interface Props {
  connection: { id: string; display_name: string };
  ar: boolean;
  disabled?: boolean;
  /** Called with the deletion log's confirmation code once the data is gone. */
  onErased: (code: string) => void;
}

/**
 * A button and its confirmation for one connection on the Connections page. Shown only to people
 * with marketing.connections_erase, and only while /api/connect/erase is served.
 */
export default function EraseConnectionData({ connection, ar, disabled = false, onErased }: Props) {
  const text = (arabic: string, english: string) => ar ? arabic : english;
  const allowed = useHas('marketing', 'marketing.connections_erase');
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (!allowed || !serviceOn('/api/connect/erase')) return null;

  async function confirm() {
    setBusy(true);
    setError('');
    try {
      const code = await eraseConnectionData(connection.id);
      setOpen(false);
      onErased(code);
    } catch {
      setError(text('تعذر تأكيد حذف البيانات. أعد المحاولة قبل افتراض أنها حُذفت.', 'The deletion could not be confirmed. Try again before assuming the data was deleted.'));
    } finally {
      setBusy(false);
    }
  }

  return <>
    <Button type="button" variant="ghost" className="mt-2 min-h-11 px-3" disabled={disabled || busy} onClick={() => { setError(''); setOpen(true); }}>
      {text('حذف البيانات المحفوظة', 'Delete stored data')}
    </Button>
    <ConfirmModal
      open={open}
      title={text('حذف كل البيانات المحفوظة لهذا الحساب؟', 'Delete all stored data for this account?')}
      message={<>
        <span>{text(
          `سيُحذف من مساحة الشركة كل ما حُفظ للحساب «${connection.display_name}»: رمز الوصول، وسجل الحساب، والحسابات المرتبطة به مثل حساب إنستغرام تحت الصفحة. لا يمكن التراجع، ولن يُحذف الحساب لدى المنصة. تبقى سجلات الإنفاق والفواتير.`,
          `Everything the company stores for “${connection.display_name}” will be deleted: its access token, its account record and the accounts found under it, such as the Instagram account under a Page. This cannot be undone, and the platform account itself is not deleted. Spend and billing records stay.`,
        )}</span>
        {error && <span className="mt-3 block font-bold text-[#8E2F22]" role="alert">{error}</span>}
      </>}
      confirmLabel={text('حذف البيانات', 'Delete data')}
      cancelLabel={text('إبقاء البيانات', 'Keep data')}
      busy={busy}
      onClose={() => setOpen(false)}
      onConfirm={() => void confirm()}
    />
  </>;
}
