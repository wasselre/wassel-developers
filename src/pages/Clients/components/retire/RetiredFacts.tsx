import { formatDate, normalizeDateValue, toDateValue } from '@/components/ui/standard/dates';
import { useStandardLanguage } from '@/components/ui/standard/language';
import { Num } from '@/components/ui/standard/Num';
import { useAppStore } from '@/stores/appStore';
import { RETIRE_TEXT } from '../../lib/retire';
import './retire.css';

/** Why a client is retired, who did it, and the day they return: what is known of them, and nothing for one retired before. */
export function RetiredFacts({ data }: { data: Record<string, unknown> }) {
  const language = useStandardLanguage();
  const t = RETIRE_TEXT[language];
  const text = (key: string) => (typeof data[key] === 'string' ? (data[key] as string).trim() : '');
  const by = useAppStore((s) => s.users.find((u) => u.id === data.retired_by));
  const name = by ? (language === 'ar' ? by.name_ar || by.name_en : by.name_en || by.name_ar) : '';
  const at = text('retired_at') && !Number.isNaN(Date.parse(text('retired_at'))) ? formatDate(toDateValue(new Date(text('retired_at'))), new Date(), language) : '';
  const day = text('retired_return_on') ? formatDate(normalizeDateValue(text('retired_return_on')), new Date(), language) : '';
  if (!text('retired_note') && !day) return null;
  return (
    <dl className="client-retired" data-client-retired>
      {text('retired_note') && <div><dt>{t.reason}</dt><dd><bdi>{text('retired_note')}</bdi></dd></div>}
      {name && <div><dt>{t.by}</dt><dd><bdi>{name}</bdi>{at && <> · <Num>{at}</Num></>}</dd></div>}
      {day && <div><dt>{t.returns}</dt><dd><Num>{day}</Num></dd></div>}
    </dl>
  );
}
