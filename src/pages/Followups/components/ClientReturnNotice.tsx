import { useStandardLanguage } from '@/components/ui/standard/language';
import { useAppStore } from '@/stores/appStore';
import { FuNotice } from '../standard';

/** On the follow-up of a client who returned on the agreed day (docs/client-retire.md): why they were retired, and by whom. */
export function ClientReturnNotice({ data }: { data: Record<string, unknown> }) {
  const isAr = useStandardLanguage() === 'ar';
  const by = useAppStore((s) => s.users.find((u) => u.id === data.client_return_by));
  if (data.next_action_rule !== 'client_return') return null;
  const note = typeof data.client_return_note === 'string' ? data.client_return_note : '';
  const name = by ? (isAr ? by.name_ar || by.name_en : by.name_en || by.name_ar) : '';
  return (
    <FuNotice tone="sand">
      <span>{isAr ? 'عاد هذا العميل في التاريخ المتفق عليه.' : 'This client returned on the agreed day.'}
      {note && <> {isAr ? 'سبب التقاعد:' : 'Why they were retired:'} <bdi>{note}</bdi>{name && <> · <bdi>{name}</bdi></>}</>}</span>
    </FuNotice>
  );
}
