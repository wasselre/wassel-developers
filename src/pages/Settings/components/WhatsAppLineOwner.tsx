/** A WhatsApp line's owner (Sales `lines.assign`), shared by the Wassel lines and the official lines' cards. */
import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import type { WhatsAppDraft } from '@/lib/whatsappSetup/config';
import { SearchPicker } from '@/components/ui/standard/SearchPicker';
import { writeFailureMessage } from '@/stores/pendingWrites';

/** Someone a sales line may belong to: an active member of the Sales workspace. */
export interface LineOwnerChoice { user_id: string; name_en: string | null; name_ar: string | null }

export async function loadLineOwnerChoices(): Promise<LineOwnerChoice[]> {
  if (!supabase) return [];
  const { data, error } = await supabase.rpc('app_whatsapp_line_owner_choices');
  if (error) { console.error('[whatsapp] line owners not read:', error.code, error.message); return []; }
  return (data ?? []) as LineOwnerChoice[];
}

/** A refused line save in plain words: the known rules by name, anything else through the app's save wording. */
export function lineSaveMessage(err: unknown, ar: boolean): string {
  const text = String((err as { message?: unknown } | null)?.message ?? err ?? '');
  if (text === 'Enter a valid phone number with its country code.') return ar ? 'أدخل رقماً صحيحاً مع رمز الدولة، أو اتركه فارغاً لإضافته لاحقاً.' : 'Enter a valid phone number with its country code, or leave it empty to add later.';
  if (text.includes('already has a WhatsApp line')) return ar ? 'لم يُحفظ: لهذا الموظف خط واتساب آخر. أزله من خطه الآخر أولاً ثم اختره هنا.' : 'Not saved: this person already has another WhatsApp line. Remove them from it first, then choose them here.';
  if (text.includes('active Sales member')) return ar ? 'لم يُحفظ: صاحب الخط يجب أن يكون عضواً نشطاً في مساحة المبيعات.' : 'Not saved: the line owner must be an active member of the Sales workspace.';
  if (text.includes('Only a sales line')) return ar ? 'لم يُحفظ: خطوط المبيعات وحدها لها صاحب.' : 'Not saved: only a sales line has an owner.';
  if (text.includes('Sales manager required')) return ar ? 'لم يُحفظ: تحديد صاحب الخط يحتاج صلاحية «عرض خطوط واتساب وتحديد مسؤول كل خط» من الإعدادات ← مساحات العمل ← المبيعات ← الأدوار.' : 'Not saved: choosing a line owner needs the «See WhatsApp lines and choose who owns each» permission (Settings → Workspaces → Sales → Roles).';
  return writeFailureMessage(err, false, ar);
}

/** What an owner save hands back: the line's owner and its new version, so the card's next save is not refused as stale. */
export type SavedLineOwner = Pick<WhatsAppDraft, 'owner_user_id' | 'version'>;

/** The salesperson this sales line belongs to (Sales managers). Project sends from their tasks go out on it.
 *  `disabled` while another step of the line runs; `onBusyChange` tells the card while the owner is being saved, so its line steps wait. */
export function LineOwnerPicker({ draft, ar, onSaved, disabled = false, onBusyChange }: {
  draft: WhatsAppDraft; ar: boolean; onSaved: (saved: SavedLineOwner) => void; disabled?: boolean; onBusyChange?: (busy: boolean) => void;
}) {
  const [members, setMembers] = useState<LineOwnerChoice[]>([]);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  // Only the people a line may belong to, behind the same `lines.assign` key (migration 20261228100000): never the whole
  // Sales workspace configuration, which needs workspace settings access.
  useEffect(() => { let live = true; void loadLineOwnerChoices().then((list) => { if (live) setMembers(list); }); return () => { live = false; }; }, []);
  const save = async (owner: string | null) => {
    if (!supabase) return;
    setBusy(true); onBusyChange?.(true); setMsg(null);
    try {
      const { data, error } = await supabase.rpc('app_whatsapp_line_owner_save', { p_session: draft.session_name, p_user: owner });
      if (error) { console.error('[whatsapp] line owner not saved:', error.code, error.message); setMsg({ ok: false, text: lineSaveMessage(error, ar) }); return; }
      // The RPC returns the updated row; its version moved, and the next save of this line must carry it.
      const row = (data ?? null) as unknown as Partial<WhatsAppDraft> | null;
      onSaved({ owner_user_id: row && row.owner_user_id !== undefined ? row.owner_user_id : owner, version: typeof row?.version === 'number' ? row.version : draft.version });
      setMsg({ ok: true, text: ar ? 'تم حفظ صاحب الخط.' : 'Line owner saved.' });
    } catch (err) {
      console.error('[whatsapp] line owner not saved:', err);
      setMsg({ ok: false, text: lineSaveMessage(err, ar) });
    } finally { setBusy(false); onBusyChange?.(false); }
  };
  const NONE = '__none__';
  const options = [
    { value: NONE, label: ar ? 'بلا صاحب' : 'No owner' },
    ...members.map((m) => ({ value: m.user_id, label: (ar ? m.name_ar || m.name_en : m.name_en || m.name_ar) || '' })),
  ];
  return <div className="grid gap-1.5 max-w-md">
    <SearchPicker
      label={ar ? 'صاحب الخط (موظف المبيعات)' : 'Line owner (salesperson)'}
      options={options}
      value={draft.owner_user_id ?? NONE}
      onChange={(value) => { if (value !== (draft.owner_user_id ?? NONE)) void save(value === NONE ? null : value); }}
      searchPlaceholder={ar ? 'اسم الموظف' : 'Name'}
      disabled={busy || disabled || !members.length}
      noRecent
    />
    <p className="text-sm text-brand-earth">{ar ? 'يرسل صاحب الخط المشاريع من مهامه عبر هذا الرقم، وتُقاس رسائله وتُسند إليه.' : 'The owner sends projects from their tasks on this number; its messages are measured and assigned to them.'}</p>
    {msg && <p role={msg.ok ? 'status' : 'alert'} className={`text-sm ${msg.ok ? 'text-green-800' : 'text-red-700'}`}>{msg.text}</p>}
  </div>;
}
