/**
 * My Work's two notices: the duty line (which duties I hold right now and until when, from app_my_duty, refreshed
 * every minute while visible; PARITY B1), shown as a header tag with the whole line behind the ⓘ, and the corrections from my own quality reviews
 * (Level Zero phase 5, acknowledged with «اطلعت عليها»; PARITY F1–F4). Both stay away when there is nothing to say or they cannot load.
 */
import { useEffect, useState } from 'react';
import { ClipboardCheck } from 'lucide-react';
import { Button } from '@/components/ui/standard/Button';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { latinDigits } from '@/components/ui/standard/format';
import type { StandardLanguage } from '@/components/ui/standard/language';
import type { PageHelp, PageTag } from '@/components/ui/standard/PageTop';
import type { MyDuty } from '@/lib/access/types';
import { loadMyDuty, myDutyLine } from '@/lib/levelZero/duties';
import { RUBRIC, acknowledgeReview, loadMyReviews, type MyReview } from '@/lib/levelZero/report';
import { workText } from './workText';

/** The duty as My Work's header shows it (P13.S1.1, S7.1; UI-SH-1, UI-SH-3): a short tag that says at a glance whether
 *  I am on duty and until when, and the whole line (which duties, the next one) behind the title's ⓘ. */
export interface DutyHeader { tag: PageTag; help: PageHelp }

/**
 * The duty line (which duties I hold right now and until when, or the next duty), refreshed every minute while visible;
 * null while it loads or cannot. Times in Latin digits (B6.1).
 */
export function useDutyHeader(language: StandardLanguage): DutyHeader | null {
  const [duty, setDuty] = useState<MyDuty | null>(null);
  useEffect(() => {
    let live = true;
    const load = () => loadMyDuty().then((d) => { if (live) setDuty(d); }).catch(() => { if (live) setDuty(null); });
    const refresh = () => { if (document.visibilityState === 'visible') void load(); };
    void load();
    const timer = setInterval(refresh, 60_000);
    document.addEventListener('visibilitychange', refresh);
    return () => { live = false; clearInterval(timer); document.removeEventListener('visibilitychange', refresh); };
  }, []);
  if (!duty) return null;
  const isAr = language === 'ar';
  const line = myDutyLine(duty, isAr);
  // The line ends in «حتى 10:00 م» / "until 10:00 pm" when the duty has an end: the tag keeps that end.
  const until = line.onDuty ? line.text.match(isAr ? / (حتى .+)$/ : / (until .+)$/)?.[1] : undefined;
  const label = line.onDuty
    ? (isAr ? `في المناوبة${until ? ` ${until}` : ''}` : `On duty${until ? ` ${until}` : ''}`)
    : (isAr ? 'لست في المناوبة' : 'Not on duty');
  return {
    tag: { key: 'duty', label: latinDigits(label), tone: line.onDuty ? 'success' : 'quiet' },
    help: { topic: isAr ? 'المناوبة' : 'Duty', content: latinDigits([line.text, line.next].filter(Boolean).join(' · ')) },
  };
}

export function QualityCorrections({ language }: { language: StandardLanguage }) {
  const t = workText(language);
  const isAr = language === 'ar';
  const [reviews, setReviews] = useState<MyReview[]>([]);
  const [failure, setFailure] = useState<{ id: string; attempt: number } | null>(null);
  useEffect(() => { void loadMyReviews().then(setReviews).catch(() => setReviews([])); }, []);
  const open = reviews.filter((r) => r.status === 'open' && (r.corrections || Object.values(r.scores).includes('fail')));
  if (!open.length) return null;
  const acknowledge = async (id: string) => {
    try {
      await acknowledgeReview(id);
      setFailure(null);
      setReviews((list) => list.map((r) => (r.id === id ? { ...r, status: 'acknowledged' } : r)));
    } catch (reason) {
      console.error('[quality] could not acknowledge the review', reason);
      setFailure((current) => ({ id, attempt: (current?.attempt ?? 0) + 1 }));
      throw reason;
    }
  };
  return (
    <section className="my-work-section" aria-labelledby="my-work-quality">
      <div className="my-work-section__head">
        <h2 id="my-work-quality"><ClipboardCheck aria-hidden="true" />{t.quality}</h2>
      </div>
      {failure && (
        <FailureBanner message={t.readFailed} attempt={failure.attempt} onRetry={() => acknowledge(failure.id)} onClose={() => setFailure(null)} />
      )}
      <ul className="my-work-list">
        {open.map((r) => (
          <li key={r.id} className="my-work-card">
            <div className="my-work-card__text">
              <p className="my-work-card__step">
                {r.subject_kind === 'call' ? t.qualityCall : t.qualityConversation}{r.client_name ? ` · ${r.client_name}` : ''}
              </p>
              <p className="my-work-card__why">
                {RUBRIC.filter(([key]) => r.scores[key] === 'fail').map(([, en, ar]) => (isAr ? ar : en)).join(isAr ? '، ' : ', ') || t.qualityNotes}
              </p>
              {r.corrections && <p className="my-work-card__why">{r.corrections}</p>}
              <p className="my-work-card__meta">{t.reviewer}{r.reviewer ? (isAr ? r.reviewer.ar : r.reviewer.en) : '—'}</p>
            </div>
            <div className="my-work-card__actions">
              <Button tone="secondary" onClick={() => acknowledge(r.id).catch(() => undefined)}>{t.read}</Button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
