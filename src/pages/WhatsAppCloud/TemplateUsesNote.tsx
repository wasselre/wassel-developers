// What sends a template, shown before it is edited or deleted (15 Dec 2026): its unfinished broadcasts and the flows
// whose steps send it. A change to what the template takes (header kind, values, link endings, offer code) refuses
// their saved values until they are filled again; a change of wording alone does not.
import { formatFull } from '@/components/ui/standard/dates';
import type { TemplateUses } from '@/lib/whatsappCloud/data';

export type UsesState = { status: 'loading' } | { status: 'failed' } | { status: 'ready'; uses: TemplateUses };

const castState = (status: string, ar: boolean) => ({ draft: ar ? 'مسودة' : 'draft', scheduled: ar ? 'مجدولة' : 'scheduled', sending: ar ? 'قيد الإرسال' : 'sending' }[status] ?? status);
const flowState = (status: string, ar: boolean) => ({ draft: ar ? 'مسودة' : 'draft', active: ar ? 'يعمل' : 'running', paused: ar ? 'متوقف' : 'paused' }[status] ?? status);

/** One line for a confirmation: how many broadcasts and flows, and their names. */
export function usesSummary(state: UsesState | null, ar: boolean): string {
  if (!state || state.status !== 'ready') return '';
  const { broadcasts, flows } = state.uses;
  if (broadcasts.length === 0 && flows.length === 0) return '';
  const names = [...broadcasts.map((b) => `«${b.name}»`), ...flows.map((f) => `«${(ar ? f.name_ar : f.name_en) || f.name_ar || f.name_en}»`)].slice(0, 6).join(ar ? '، ' : ', ');
  return ar ? `يستخدمه الآن ${broadcasts.length} رسالة جماعية و${flows.length} مسار: ${names}.`
    : `In use now by ${broadcasts.length} broadcast${broadcasts.length === 1 ? '' : 's'} and ${flows.length} flow${flows.length === 1 ? '' : 's'}: ${names}.`;
}

export default function TemplateUsesNote({ state, ar }: { state: UsesState | null; ar: boolean }) {
  const t = (en: string, arText: string) => (ar ? arText : en);
  if (!state) return null;
  if (state.status === 'loading') return <p className="wa-card__line" role="status">{t('Checking what uses this template…', 'نتحقق مما يستخدم هذا القالب…')}</p>;
  if (state.status === 'failed') {
    return <p className="wa-card__line wa-tpl__problem" role="alert">{t('What uses this template could not be read. Check its broadcasts and flows before changing the values it takes.', 'تعذّرت قراءة ما يستخدم هذا القالب. راجع رسائله الجماعية ومساراته قبل تغيير القيم التي يأخذها.')}</p>;
  }
  const { broadcasts, flows } = state.uses;
  if (broadcasts.length === 0 && flows.length === 0) {
    return <p className="wa-card__line" role="status">{t('No unfinished broadcast or flow uses this template.', 'لا تستخدم هذا القالب أي رسالة جماعية لم تنتهِ ولا أي مسار.')}</p>;
  }
  return (
    <section className="wa-tpl__uses" aria-label={t('What uses this template', 'ما يستخدم هذا القالب')}>
      <p className="wa-tpl__uses-title">{t('In use now', 'يُستخدم الآن')}</p>
      <ul>
        {broadcasts.map((b) => (
          <li key={b.id}><bdi>{b.name}</bdi> · {t('broadcast', 'رسالة جماعية')} {castState(b.status, ar)}
            {b.scheduled_at && b.status === 'scheduled' ? ` · ${formatFull(new Date(b.scheduled_at), new Date(), ar ? 'ar' : 'en')}` : ''}</li>
        ))}
        {flows.map((f) => (
          <li key={f.id}><bdi>{(ar ? f.name_ar : f.name_en) || f.name_ar || f.name_en}</bdi> · {t('flow', 'مسار')} {flowState(f.status, ar)} · {ar ? `${f.steps} خطوة` : `${f.steps} step${f.steps === 1 ? '' : 's'}`}</li>
        ))}
      </ul>
      <p className="wa-card__line">{t('Changing the wording leaves them as they are. Changing what it takes (the header kind, a value, a link ending or the offer code) stops them sending it until each is opened and its values filled again.',
        'تغيير النص لا يمسّها. أما تغيير ما يأخذه القالب (نوع العنوان أو قيمة أو نهاية رابط أو رمز العرض) فيوقف إرسالها له حتى يُفتح كل منها وتُملأ قيمه من جديد.')}</p>
    </section>
  );
}
