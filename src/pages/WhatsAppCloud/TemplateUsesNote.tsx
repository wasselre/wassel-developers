// What sends a template, shown before it is edited or deleted (15 Dec 2026): its unfinished broadcasts and the flows
// whose steps send it. A change to the values the template needs (templateShape) returns its scheduled broadcasts to
// drafts, stops one that is sending and holds its flow steps until their values are filled again; wording does not.
// Names show only to someone whose role opens broadcasts (or flows); everyone else sees how many.
import { formatFull } from '@/components/ui/standard/dates';
import { Button } from '@/components/ui/standard/Button';
import type { TemplateUses } from '@/lib/whatsappCloud/data';

export type UsesState = { status: 'loading' } | { status: 'failed' } | { status: 'ready'; uses: TemplateUses };

const castState = (status: string, ar: boolean) => ({ draft: ar ? 'مسودة' : 'draft', scheduled: ar ? 'مجدولة' : 'scheduled', sending: ar ? 'قيد الإرسال' : 'sending' }[status] ?? status);
const flowState = (status: string, ar: boolean) => ({ draft: ar ? 'مسودة' : 'draft', active: ar ? 'يعمل' : 'running', paused: ar ? 'متوقف' : 'paused' }[status] ?? status);

/** Arabic counted nouns: one, two, 3–10 (plural), 11 and over (singular). */
function arCount(n: number, one: string, two: string, few: string, many: string, hundreds = many): string {
  if (n === 1) return one;
  if (n === 2) return two;
  const rest = n % 100;
  // 3–10 take the plural; 11–99 the singular (accusative); a round hundred and 1–2 over it the singular (genitive).
  return rest >= 3 && rest <= 10 ? `${n} ${few}` : rest >= 11 ? `${n} ${many}` : `${n} ${hundreds}`;
}
export const broadcastCount = (n: number, ar: boolean) => (ar ? arCount(n, 'رسالة جماعية واحدة', 'رسالتان جماعيتان', 'رسائل جماعية', 'رسالة جماعية') : `${n} broadcast${n === 1 ? '' : 's'}`);
export const flowCount = (n: number, ar: boolean) => (ar ? arCount(n, 'مسار واحد', 'مساران', 'مسارات', 'مساراً', 'مسار') : `${n} flow${n === 1 ? '' : 's'}`);
const stepCount = (n: number, ar: boolean) => (ar ? arCount(n, 'خطوة واحدة', 'خطوتان', 'خطوات', 'خطوة') : `${n} step${n === 1 ? '' : 's'}`);

const flowName = (f: TemplateUses['flows'][number], ar: boolean) => (ar ? f.name_ar : f.name_en) || f.name_ar || f.name_en;

/** One line for a confirmation: what uses it, named where the person may see the names. Empty when nothing does. */
export function usesSummary(state: UsesState | null, ar: boolean): string {
  if (!state || state.status !== 'ready') return '';
  const { broadcasts, flows } = state.uses;
  if (broadcasts.length === 0 && flows.length === 0) return '';
  const parts = [broadcasts.length > 0 ? broadcastCount(broadcasts.length, ar) : '', flows.length > 0 ? flowCount(flows.length, ar) : ''].filter(Boolean);
  const all = [...broadcasts.map((b) => b.name), ...flows.map((f) => flowName(f, ar))].filter((n): n is string => !!n);
  const shown = all.slice(0, 5).map((n) => (ar ? `«${n}»` : `“${n}”`));
  const more = all.length - shown.length;
  const names = shown.length === 0 ? '' : `: ${shown.join(ar ? '، ' : ', ')}${more > 0 ? (ar ? ` و${more} غيرها` : ` and ${more} more`) : ''}`;
  return ar ? `يستخدمه الآن ${parts.join(' و')}${names}.` : `In use now by ${parts.join(' and ')}${names}.`;
}

export default function TemplateUsesNote({ state, ar, onRetry }: { state: UsesState | null; ar: boolean; onRetry?: () => void }) {
  const t = (en: string, arText: string) => (ar ? arText : en);
  if (!state) return null;
  if (state.status === 'loading') return <p className="wa-card__line" role="status">{t('Checking what sends this template…', 'نتحقق مما يرسل هذا القالب…')}</p>;
  if (state.status === 'failed') {
    return (
      <div className="grid gap-2" role="alert">
        <p className="wa-card__line wa-tpl__problem">{t('What sends this template could not be read. Check its broadcasts and flows before changing the values it needs.', 'تعذّرت قراءة ما يرسل هذا القالب. راجع رسائله الجماعية ومساراته قبل تغيير القيم التي يحتاجها.')}</p>
        {onRetry && <div><Button tone="secondary" onClick={onRetry}>{t('Try again', 'إعادة المحاولة')}</Button></div>}
      </div>
    );
  }
  const { broadcasts, flows } = state.uses;
  if (broadcasts.length === 0 && flows.length === 0) {
    return <p className="wa-card__line" role="status">{t('No unfinished broadcast or flow sends this template.', 'لا ترسل هذا القالب أي رسالة جماعية لم تنتهِ، ولا أي مسار.')}</p>;
  }
  return (
    <section className="wa-tpl__uses" aria-label={t('What sends this template', 'ما يرسل هذا القالب')}>
      <p className="wa-tpl__uses-title">{t('What sends this template', 'ما يرسل هذا القالب')}</p>
      <ul>
        {broadcasts.map((b) => (
          <li key={b.id}>{b.name ? <><bdi>{b.name}</bdi> · </> : null}{t('broadcast', 'رسالة جماعية')} {castState(b.status, ar)}
            {b.scheduled_at && b.status === 'scheduled' ? ` · ${formatFull(new Date(b.scheduled_at), new Date(), ar ? 'ar' : 'en')}` : ''}</li>
        ))}
        {flows.map((f) => {
          const name = flowName(f, ar);
          return <li key={f.id}>{name ? <><bdi>{name}</bdi> · </> : null}{t('flow', 'مسار')} {flowState(f.status, ar)} · {stepCount(f.steps, ar)}</li>;
        })}
      </ul>
      <p className="wa-card__line">{t('Changing the wording leaves them as they are. If the values it needs change (a value in the text or the header, a link ending, or the offer code), scheduled broadcasts go back to drafts, one that is sending stops, and flow steps wait until their values are filled again.',
        'تغيير النص لا يؤثر فيها. أما إذا تغيّرت القيم التي يحتاجها القالب (قيمة في النص أو العنوان، أو نهاية رابط، أو رمز العرض)، فتعود الرسائل المجدولة إلى المسودات، وتتوقف الرسالة الجارية عن إكمال الإرسال، وتنتظر خطوات المسارات حتى تُعبّأ قيمها من جديد.')}</p>
    </section>
  );
}
