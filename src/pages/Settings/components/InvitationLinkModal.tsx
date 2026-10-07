import { useState } from 'react';
import { Copy, Check } from 'lucide-react';
import Button from '@/components/ui/Button';
import Modal from '@/components/ui/Modal';

export interface InvitationLink { email: string; url: string }
export default function InvitationLinkModal({ invitation, isAr, onClose }: {
  invitation: InvitationLink | null; isAr: boolean; onClose: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  const copy = async () => {
    if (!invitation) return;
    try { await navigator.clipboard.writeText(invitation.url); setCopied(true); setCopyFailed(false); }
    catch { setCopyFailed(true); }
  };
  return <Modal open={!!invitation} onClose={onClose} title={isAr ? 'رابط الدعوة جاهز' : 'Invitation link ready'}
    footer={<Button variant="ghost" onClick={onClose}>{isAr ? 'إغلاق' : 'Close'}</Button>}>
    <div className="space-y-4">
      <p className="font-bold break-all" dir="ltr">{invitation?.email}</p>
      <p className="text-sm text-charcoal/70">{isAr
        ? 'انسخ الرابط وشاركه مع هذا الشخص ليحدد كلمة المرور ويدخل إلى حسابه. لم تُرسل رسالة بريد إلكتروني.'
        : 'Copy and share this link with the person so they can set a password and sign in. No email has been sent.'}</p>
      <input aria-label={isAr ? 'رابط الدعوة' : 'Invitation link'} readOnly value={invitation?.url ?? ''} dir="ltr"
        onFocus={event => event.currentTarget.select()} className="w-full rounded-xl border border-sand/40 p-3 text-sm" />
      <Button onClick={() => void copy()}>{copied ? <Check size={16} /> : <Copy size={16} />}
        {copied ? (isAr ? 'تم النسخ' : 'Copied') : (isAr ? 'نسخ رابط الدعوة' : 'Copy invitation link')}</Button>
      {copyFailed && <p role="alert" className="text-sm text-red-600">{isAr ? 'تعذّر النسخ تلقائيًا. حدد الرابط وانسخه يدويًا.' : 'Could not copy automatically. Select the link and copy it manually.'}</p>}
      <p className="text-xs text-charcoal/50">{isAr ? 'الرابط للاستخدام مرة واحدة. إن انتهت صلاحيته، أنشئ رابطًا جديدًا من قائمة الأشخاص.' : 'The link can be used once. If it expires, create a new one from People.'}</p>
    </div>
  </Modal>;
}
