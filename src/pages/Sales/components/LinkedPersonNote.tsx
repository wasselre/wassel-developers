import { Link } from 'react-router-dom';
import { icons } from '@/components/ui/standard/icons';
import { standardDirection, useStandardLanguage } from '@/components/ui/standard/language';
import { linkedClientLabel, relationshipLabel, type LinkedTo } from '@/lib/appSales/linkedPeople';

const TEXT = {
  ar: { to: 'مرتبط بـ:', comma: '، ', open: 'فتح العميل', person: 'الشخص:', warn: 'يتحدث إليك قريب العميل أو من يمثله. لا تذكر له ميزانية العميل أو زياراته.' },
  en: { to: 'Linked to:', comma: ', ', open: 'Open the client', person: 'Person:', warn: "This is someone linked to the client, not the client. Don't tell them the client's budget or visits." },
} as const;

/** «مرتبط بالعميل: …، زوجة» where a linked person writes, calls or is being added. One line per client: the employee chooses. */
export function LinkedPersonNote({ people, hint }: { people: LinkedTo[]; hint?: string }) {
  const language = useStandardLanguage();
  if (people.length === 0) return null;
  const t = TEXT[language];
  return (
    <div className="standard-field flex flex-col gap-2 rounded-xl border border-brand-sand bg-white p-3" dir={standardDirection(language)} role="status" data-linked-to={people.length}>
      {people.map((person) => (
        <div key={person.person_id} className="flex flex-wrap items-center gap-3">
          <span aria-hidden="true" className="shrink-0 text-brand-earth"><icons.sales size={20} /></span>
          <p className="min-w-[180px] flex-1 text-base text-brand-shade">
            {t.to} <b><bdi>{linkedClientLabel(person, language === 'ar')}</bdi></b>{t.comma}{relationshipLabel(person.relationship, language === 'ar')} · {t.person} <bdi>{person.name}</bdi>
          </p>
          {person.can_open && <Link className="standard-button standard-button--secondary" to={`/model/clients/${person.client_id}`}>{t.open}</Link>}
        </div>
      ))}
      <p className="standard-field__hint">{hint ?? t.warn}</p>
    </div>
  );
}

const ADD = {
  ar: { hint: 'الإضافة تفتح لهذا الشخص ملفاً خاصاً به، ويبقى الربط.', unknown: 'هذا الرقم لشخص مرتبط بعميل لدى زميل.' },
  en: { hint: 'Adding them opens a profile of their own, and the link stays.', unknown: 'This number belongs to someone linked to a colleague\'s client.' },
} as const;

/** Where a linked person's number is typed for a new client: adding them is allowed, and this says what it does. */
export function LinkedNumberNote({ people }: { people: LinkedTo[] }) {
  const language = useStandardLanguage();
  const t = ADD[language];
  if (people.length > 0) return <LinkedPersonNote people={people} hint={t.hint} />;
  return (
    <div className="standard-field rounded-xl border border-brand-sand bg-white p-3" dir={standardDirection(language)} role="status" data-linked-to="0">
      <p className="text-base font-bold text-brand-shade">{t.unknown}</p>
      <p className="standard-field__hint">{t.hint}</p>
    </div>
  );
}
