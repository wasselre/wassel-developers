/**
 * «تسجيل طلب غير مجاب» from anywhere: pick the client, then the existing
 * LogUnansweredRequestModal (which creates ONLY the request — the workflow on
 * its create moves the client and opens the search task; see that modal).
 * Used by the requests tab and the Sales Tools menu.
 * On the design standard (SPEC L5, P4.2): the client step is a standard pop-up with the search picker, the clients
 * the person can see (the store is row-security scoped), found by name or any phone number, recent choices first.
 */
import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Overlay } from '@/components/ui/standard/Overlay';
import { SearchPicker, type SearchOption } from '@/components/ui/standard/SearchPicker';
import { phone as formatPhone } from '@/components/ui/standard/format';
import { useAppStore } from '@/stores/appStore';
import { phoneFieldSlugs } from '@/lib/haberchat/normalize';
import LogUnansweredRequestModal from '@/pages/Clients/components/LogUnansweredRequestModal';

/**
 * BW-5: the pop-up's only job is finding the client, so «اختر العميل» takes the pop-up's first focus (the Overlay
 * focuses `[data-overlay-initial-focus]` when it opens; this runs before it). SearchPicker has no option to open its
 * list on its own yet, so one Enter or tap opens the search box (shared need, reported).
 */
function FirstFocusOnPicker({ children }: { children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { box.current?.querySelector('[data-picker-trigger]')?.setAttribute('data-overlay-initial-focus', ''); }, []);
  return <div ref={box} className="flex flex-col gap-3">{children}</div>;
}

export default function LogRequestFlow({ onClose }: { onClose: () => void }) {
  const isAr = useAppStore((s) => s.language) === 'ar';
  const models = useAppStore((s) => s.models);
  const records = useAppStore((s) => s.records);
  const [clientId, setClientId] = useState<string | null>(null);
  const t = (ar: string, en: string) => (isAr ? ar : en);

  const clientsModel = useMemo(() => models.find((m) => m.name === 'clients') ?? null, [models]);
  const options = useMemo<SearchOption[]>(() => {
    if (!clientsModel) return [];
    const slugs = phoneFieldSlugs(clientsModel);
    return (records[clientsModel.id] ?? []).map((r) => {
      const d = r.data as Record<string, unknown>;
      const numbers = slugs.map((s) => d[s]).filter((v): v is string => typeof v === 'string' && v.trim() !== '');
      const name = typeof d.client_name === 'string' && d.client_name.trim() ? d.client_name : t('عميل بلا اسم', 'Unnamed client');
      // The phone is isolated left-to-right so «050 000 0001» never reverses in Arabic (B6.6).
      return { value: r.id, label: name, description: numbers[0] ? `⁦${formatPhone(numbers[0])}⁩` : undefined, keywords: numbers.join(' ') };
    });
  }, [clientsModel, records, isAr]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!clientId) {
    return (
      <Overlay open onClose={onClose} title={t('تسجيل طلب غير مجاب — اختر العميل', 'Log an unanswered request — pick the client')}
        secondary={{ label: t('إغلاق', 'Close'), onClick: onClose }}>
        <FirstFocusOnPicker>
          {clientsModel
            ? <SearchPicker label={t('العميل', 'Client')} options={options} value="" onChange={(value) => setClientId(value)} recentKey="log-request-client"
                placeholder={t('اختر العميل', 'Pick the client')} searchPlaceholder={t('اكتب اسم العميل أو رقم جواله', 'Type a client name or phone number')} />
            : <p className="text-base text-brand-earth">{t('نموذج العملاء غير متاح', 'Clients model is not available')}</p>}
        </FirstFocusOnPicker>
      </Overlay>
    );
  }
  return (
    // The modal toasts its own outcome and closes itself on save.
    <LogUnansweredRequestModal clientId={clientId} isAr={isAr} onClose={onClose} />
  );
}
