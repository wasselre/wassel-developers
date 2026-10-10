import { useAppStore } from '@/stores/appStore';
import { closeManyChatPopup, useManyChatPopup } from '@/lib/manychatPopup';
import type { ClientHistoryApi } from '@/lib/manychatClientHistory/client';
import ClientManyChatModal from '@/pages/Clients/components/ClientManyChatModal';

export default function GlobalManyChatPopup({ api }: { api?: ClientHistoryApi }) {
  const target = useManyChatPopup(s => s.target);
  const isAr = useAppStore(s => s.language === 'ar');
  return target ? <ClientManyChatModal key={`${target.clientId ?? ''}:${target.contactId}`} clientId={target.clientId ?? undefined}
    contactId={target.contactId} clientName={target.displayName} isAr={isAr} onClose={closeManyChatPopup} api={api} /> : null;
}
