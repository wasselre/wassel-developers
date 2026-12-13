import type { ReactNode } from 'react';
import { icons } from '@/components/ui/standard/icons';
import { standardDirection, useStandardLanguage } from '@/components/ui/standard/language';
import type { RegisteredClient } from '@/lib/appSales/colleagueClient';

export const COLLEAGUE_TEXT = {
  ar: {
    with: 'هذا العميل لدى',
    stays: 'يبقى العميل لديه، وله مكالمة ما بعد الزيارة.',
    noOwner: 'هذا العميل مسجّل بلا مسؤول.',
    noOwnerNext: 'سجّل الزيارة، ويصل إشعار للمدير.',
    retired: 'هذا العميل مسجّل وأُوقف التعامل معه.',
    retiredNext: 'اطلب من المدير إعادته.',
    yours: 'هذا الرقم مسجّل لعميل يمكنك فتحه.',
    yoursNext: 'افتح صفحته بدلاً من إضافته مرة أخرى.',
    open: 'فتح العميل',
    notifyOwner: 'إشعاره وتسجيل الزيارة',
    notifyManager: 'إشعار المدير وتسجيل الزيارة',
    registered: 'هذا الرقم مسجّل لعميل موجود.',
    told: { owner: 'سُجلت الزيارة ووصل الإشعار إلى مسؤول العميل', cover: 'سُجلت الزيارة ووصل الإشعار إلى من ينوب عن مسؤول العميل', manager: 'سُجلت الزيارة ووصل الإشعار إلى المدير', none: 'سُجلت الزيارة على العميل' },
  },
  en: {
    with: 'This client is with',
    stays: 'They keep the client and the after-visit call.',
    noOwner: 'This client is registered and has no owner.',
    noOwnerNext: 'Log the visit and the manager is notified.',
    retired: 'This client is registered and retired.',
    retiredNext: 'Ask a manager to bring them back.',
    yours: 'This number belongs to a client you can open.',
    yoursNext: 'Open their page instead of adding them again.',
    open: 'Open the client',
    notifyOwner: 'Notify them and log the visit',
    notifyManager: 'Notify the manager and log the visit',
    registered: 'This number belongs to a registered client.',
    told: { owner: "Visit logged and the client's owner notified", cover: "Visit logged and the owner's cover notified", manager: 'Visit logged and the manager notified', none: 'Visit logged on the client' },
  },
} as const;

const TITLE = { no_owner: 'noOwner', retired: 'retired', yours: 'yours' } as const;
const NEXT = { colleague: 'stays', no_owner: 'noOwnerNext', retired: 'retiredNext', yours: 'yoursNext' } as const;

/** One compact line under the phone number: who the client is with, and the one thing to do about it. */
export function ColleagueClientNote({ client, action }: { client: RegisteredClient; action?: ReactNode }) {
  const language = useStandardLanguage();
  const t = COLLEAGUE_TEXT[language];
  const name = (language === 'ar' ? client.owner_name_ar : client.owner_name_en) ?? '';
  return (
    <div
      className="standard-field flex flex-wrap items-center gap-3 rounded-xl border border-brand-sand bg-white p-3"
      dir={standardDirection(language)}
      role="status"
      data-colleague-client={client.state}
    >
      <span aria-hidden="true" className="shrink-0 text-brand-earth"><icons.sales size={20} /></span>
      <div className="min-w-[200px] flex-1">
        <p className="text-base font-bold text-brand-shade">
          {client.state === 'colleague' ? <>{t.with} <bdi>{name}</bdi></> : t[TITLE[client.state]]}
        </p>
        <p className="standard-field__hint">{t[NEXT[client.state]]}</p>
      </div>
      {action}
    </div>
  );
}
