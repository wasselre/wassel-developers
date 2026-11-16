import { Link } from 'react-router-dom';
import { AlertTriangle, Wallet } from 'lucide-react';
import { useAppStore } from '@/stores/appStore';
import { useHas } from '@/lib/access/useAccess';
import { loadBillingWaitLines, loadDownLines, type BillingWaitLine, type DownLine } from '@/lib/whatsappLine/client';
import { hasNewContactRestriction, lineDownAction, lineDownEffect, lineDownTitle, lineName, lineRestrictionText } from '@/lib/whatsappLine/labels';
import { usePolled } from '@/lib/whatsappLine/usePolled';

/** One row per line that is down or has an active new-contact restriction. */
export function LineDownAlert({ lines, isAr, canFix, className = '' }: { lines: DownLine[]; isAr: boolean; canFix: boolean; className?: string }) {
  if (lines.length === 0) return null;
  return (
    <div role="alert" dir={isAr ? 'rtl' : 'ltr'} className={`shrink-0 space-y-2 border border-[rgba(107,66,38,0.30)] bg-[#F6DED8] px-4 py-3 text-base text-[#8E2F22] ${className}`}>
      {lines.map((line) => {
        const restricted = !line.is_outage && hasNewContactRestriction(line);
        return (
          <div key={line.session_name} className="flex flex-col gap-3 sm:flex-row sm:items-start">
            <AlertTriangle size={20} aria-hidden="true" className="mt-0.5 shrink-0" />
            <div className="min-w-0 flex-1">
              <div className="font-bold">{restricted ? lineName(line, isAr) : lineDownTitle(line, isAr)}</div>
              <div className="mt-1 leading-6">
                {restricted ? lineRestrictionText(line, isAr) : <><span className="hidden md:inline">{lineDownEffect(isAr)} </span>{lineDownAction(line, isAr, canFix)}</>}
              </div>
            </div>
            {canFix && (
              <Link to="/settings/whatsapp?tab=numbers" className="inline-flex min-h-11 shrink-0 items-center justify-center rounded-xl border border-[rgba(107,66,38,0.30)] bg-[#FFFFFF] px-4 py-2 text-sm font-bold text-[#6B4226] sm:min-h-10">
                {isAr ? 'إعدادات واتساب' : 'WhatsApp settings'}
              </Link>
            )}
          </div>
        );
      })}
    </div>
  );
}

/**
 * One row per Wassel line whose grace days ran out while the wallet is owed. Not an outage: replies and people's
 * own messages keep going; only the assistant's new messages wait until the wallet is topped up.
 */
export function LineBillingWaitNotice({ lines, isAr, className = '' }: { lines: BillingWaitLine[]; isAr: boolean; className?: string }) {
  if (lines.length === 0) return null;
  return (
    <div role="status" dir={isAr ? 'rtl' : 'ltr'} className={`shrink-0 space-y-2 border border-[rgba(107,66,38,0.30)] bg-[#E8D9C0] px-4 py-3 text-base text-[#302820] ${className}`}>
      {lines.map((line) => (
        <div key={line.session_name} className="flex items-start gap-3">
          <Wallet size={20} aria-hidden="true" className="mt-0.5 shrink-0" />
          <div className="min-w-0 flex-1">
            <div className="font-bold">{isAr ? line.label_ar : line.label_en}</div>
            <div className="mt-1 leading-6">{isAr
              ? 'رسائل المساعد الجديدة على هذا الخط تنتظر حتى شحن المحفظة؛ الردود ورسائلكم أنتم مستمرة.'
              : 'The assistant’s new messages on this line wait until the wallet is topped up; replies and your own messages continue.'}</div>
          </div>
        </div>
      ))}
    </div>
  );
}

const NONE: DownLine[] = [];
const NO_WAIT: BillingWaitLine[] = [];

/**
 * Shows a real outage after its grace period, or a WORKING line whose new chats are limited.
 * Replies keep working under a restriction, so that reading never becomes a down-line claim.
 */
export default function WhatsAppLineBanner({ className }: { className?: string }) {
  const isAr = useAppStore((s) => s.language === 'ar');
  const canSee = useHas('sales', 'conversations.line_status');
  const canSeeConnections = useHas('technical', 'connections.view');
  const canFix = useHas('technical', 'connections.manage');
  const [lines] = usePolled(loadDownLines, NONE, canSee || canSeeConnections, 'line status');
  const [waiting] = usePolled(loadBillingWaitLines, NO_WAIT, canSee || canSeeConnections, 'line billing');
  return <>
    <LineDownAlert lines={lines.filter((l) => l.is_outage || hasNewContactRestriction(l))} isAr={isAr} canFix={canFix} className={className} />
    <LineBillingWaitNotice lines={waiting} isAr={isAr} className={className} />
  </>;
}
