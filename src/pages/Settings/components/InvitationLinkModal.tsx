import { useEffect, useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { Button } from '@/components/ui/standard/Button';
import { Overlay } from '@/components/ui/standard/Overlay';
import { TextField } from '@/components/ui/standard/Field';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { UserFacingError } from '@/components/ui/standard/UserFacingError';

export interface InvitationLink { email: string; url: string }
export default function InvitationLinkModal({ invitation, isAr, onClose }: { invitation: InvitationLink | null; isAr: boolean; onClose: () => void }) {
  const [copied, setCopied] = useState(false), [failed, setFailed] = useState(false), [attempt, setAttempt] = useState(0);
  useEffect(() => { if (!copied) return; const timer = window.setTimeout(() => setCopied(false), 2000); return () => window.clearTimeout(timer); }, [copied]);
  const copy = async () => {
    if (!invitation) return;
    try { await navigator.clipboard.writeText(invitation.url); setCopied(true); setFailed(false); }
    catch { setFailed(true); setAttempt((value) => value + 1); throw new UserFacingError(isAr ? 'تعذّر النسخ. حدد الرابط وانسخه يدوياً.' : 'Could not copy. Select the link and copy it manually.'); }
  };
  return <Overlay open={Boolean(invitation)} onClose={onClose} title={isAr ? 'رابط الدعوة جاهز' : 'Invitation link ready'}
    secondary={{ label: isAr ? 'إغلاق' : 'Close', onClick: onClose }}>
    <div className="grid gap-4">
      <p className="text-base font-bold break-all" dir="ltr">{invitation?.email}</p>
      <p className="text-lg">{isAr ? 'انسخ الرابط وشاركه مع هذا الشخص ليحدد كلمة المرور ويدخل إلى حسابه. لم تُرسل رسالة بريد إلكتروني.' : 'Copy and share this link with the person so they can set a password and sign in. No email has been sent.'}</p>
      {failed && <FailureBanner message={isAr ? 'تعذّر النسخ تلقائياً. بيانات الرابط ما زالت هنا؛ أعد المحاولة أو انسخه يدوياً.' : 'Could not copy automatically. The link is still here; retry or copy it manually.'} attempt={attempt} onClose={() => setFailed(false)} onRetry={copy} />}
      <TextField label={isAr ? 'رابط الدعوة' : 'Invitation link'} readOnly value={invitation?.url ?? ''} onChange={() => undefined} dir="ltr"
        inputRef={(node) => { node?.setAttribute('data-overlay-initial-focus', ''); }} onFocus={() => { const node = document.activeElement; if (node instanceof HTMLInputElement) node.select(); }} />
      <Button icon={copied ? <Check size={20} aria-hidden /> : <Copy size={20} aria-hidden />} fullWidth onClick={async () => { try { await copy(); } catch { /* The retained, retryable banner owns this failure. */ } }}>{copied ? (isAr ? 'تم النسخ' : 'Copied') : (isAr ? 'نسخ رابط الدعوة' : 'Copy invitation link')}</Button>
      <p className="text-sm text-(--standard-earth)">{isAr ? 'الرابط للاستخدام مرة واحدة. إن انتهت صلاحيته، أنشئ رابطاً جديداً من قائمة الأشخاص.' : 'The link can be used once. If it expires, create a new one from People.'}</p>
    </div>
  </Overlay>;
}
