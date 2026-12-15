/**
 * Small pieces the Campaigns screens share: spend that is never a false zero, the platforms line, the agent's tag and
 * one confirmation for decisions that cannot be undone (approving or refusing money and changes).
 */
import { useState, type ReactNode } from 'react';
import { Bot } from 'lucide-react';
import { StatusChip } from '@/components/ui/standard/Chips';
import { ConfirmAction } from '@/components/ui/standard/ConfirmAction';
import { PlatformMark } from '@/components/ui/standard/PlatformMark';
import { UserFacingError } from '@/components/ui/standard/UserFacingError';
import type { CampaignRow, Spend } from '@/lib/marketingCampaigns/api';
import { formats } from '../StudioMetaNumbers';
import { MEDIUM_WORDS, errorText, isStale, platformWord, say } from './words';

export type Money = ReturnType<typeof formats>;

/** Spend as it may be said: «غير معروف» when unknown, the known part marked as partial, «—» when nothing spends. */
export function spendWords(spend: Spend | null | undefined, f: Money, ar: boolean): { text: string; partial: boolean; unknown: boolean } {
  if (!spend || spend.status === 'none') return { text: '—', partial: false, unknown: false };
  if (spend.status === 'unknown' || (spend.status !== 'partial' && spend.total == null)) return { text: ar ? 'غير معروف' : 'Not known', partial: false, unknown: true };
  if (spend.status === 'partial') return { text: spend.known_part == null ? (ar ? 'غير معروف' : 'Not known') : f.money(spend.known_part), partial: true, unknown: spend.known_part == null };
  return { text: f.money(spend.total), partial: false, unknown: false };
}
export function SpendText({ spend, f, ar }: { spend: Spend | null | undefined; f: Money; ar: boolean }) {
  const w = spendWords(spend, f, ar);
  return <span className="cmp-spend"><bdi>{w.text}</bdi>{w.partial && <span className="cmp-quiet"> {ar ? '(جزء معروف)' : '(known part)'}</span>}</span>;
}

/** The campaign's platforms (or its offline medium), each with its mark and name. */
export function PlatformsLine({ c, ar }: { c: Pick<CampaignRow, 'kind' | 'platforms' | 'offline_medium'>; ar: boolean }) {
  if (c.kind === 'offline') return <span className="cmp-platforms">{say(ar, MEDIUM_WORDS[c.offline_medium ?? 'other'])}</span>;
  if (!c.platforms.length) return <span className="cmp-platforms cmp-quiet">{ar ? 'بلا منصة بعد' : 'No platform yet'}</span>;
  return (
    <span className="cmp-platforms">
      {c.platforms.map((p) => <span key={p} className="cmp-platform"><PlatformMark platform={p} size={24} />{platformWord(ar, p)}</span>)}
    </span>
  );
}

export function AgentTag({ ar }: { ar: boolean }) {
  return <StatusChip tone="sand" className="cmp-agent-tag"><Bot aria-hidden="true" size={16} /> {ar ? 'من الوكيل' : 'From the agent'}</StatusChip>;
}

export interface Decision {
  title: string;
  consequence: string;
  actionLabel: string;
  run: () => Promise<unknown>;
  details?: ReactNode;
}
/** One confirmation at a time for an irreversible decision (P3.2); a refusal shows its reason inside it. */
export function useDecision(ar: boolean, after: () => void | Promise<void>) {
  const [open, setOpen] = useState<Decision | null>(null);
  const node = open ? (
    <ConfirmAction open onClose={() => setOpen(null)} title={open.title} consequence={open.consequence} actionLabel={open.actionLabel} details={open.details}
      onConfirm={async () => {
        try { await open.run(); } catch (e) {
          console.error('[campaigns] decision', e);
          // «حدّثنا الصفحة»: someone else decided first, so the page reloads before the refusal is shown.
          if (isStale(e)) await Promise.resolve(after()).catch(() => undefined);
          throw new UserFacingError(errorText(e, ar));
        }
        await after();
      }} />
  ) : null;
  return { ask: setOpen, node };
}

export const pct = (part: number | null | undefined, whole: number | null | undefined) => (part == null || !whole ? null : Math.round((part / whole) * 100));
