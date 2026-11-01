import { Link } from 'react-router-dom';
import { AlertTriangle } from 'lucide-react';
import { useAppStore } from '@/stores/appStore';
import { useHas } from '@/lib/access/useAccess';
import { loadDownLines, type DownLine } from '@/lib/whatsappLine/client';
import { lineDownAction, lineDownEffect, lineDownTitle } from '@/lib/whatsappLine/labels';
import { usePolled } from '@/lib/whatsappLine/usePolled';

/** The strip itself, one row per line. Renders nothing while every line is up. */
export function LineDownAlert({ lines, isAr, canFix, className = '' }: { lines: DownLine[]; isAr: boolean; canFix: boolean; className?: string }) {
  if (lines.length === 0) return null;
  return (
    <div role="alert" dir={isAr ? 'rtl' : 'ltr'} className={`shrink-0 border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-800 space-y-2 ${className}`}>
      {lines.map((line) => (
        <div key={line.session_name} className="flex items-start gap-3">
          <AlertTriangle size={18} className="mt-0.5 shrink-0" />
          <div className="min-w-0 flex-1">
            <div className="font-bold">{lineDownTitle(line, isAr)}</div>
            {/* A phone keeps the line and what to do: the screen is short once the keyboard opens. */}
            <div className="mt-0.5"><span className="hidden md:inline">{lineDownEffect(isAr)} </span>{lineDownAction(line, isAr, canFix)}</div>
          </div>
          {canFix && (
            <Link to="/settings/whatsapp?tab=numbers" className="shrink-0 rounded-lg bg-red-700 px-3 py-1.5 text-xs font-bold text-white hover:bg-red-800">
              {isAr ? 'إعدادات واتساب' : 'WhatsApp settings'}
            </Link>
          )}
        </div>
      ))}
    </div>
  );
}

const NONE: DownLine[] = [];

/**
 * Says so, loudly, when a WhatsApp line is down: on Chats and across the Sales workspace,
 * for as long as it lasts, and it goes by itself when the line is back. Only a real outage
 * shows: a restart stays inside the grace period.
 */
export default function WhatsAppLineBanner({ className }: { className?: string }) {
  const isAr = useAppStore((s) => s.language === 'ar');
  const canSee = useHas('sales', 'conversations.line_status');
  const canSeeConnections = useHas('technical', 'connections.view');
  const canFix = useHas('technical', 'connections.manage');
  const [lines] = usePolled(loadDownLines, NONE, canSee || canSeeConnections, 'line status');
  return <LineDownAlert lines={lines.filter((l) => l.is_outage)} isAr={isAr} canFix={canFix} className={className} />;
}
