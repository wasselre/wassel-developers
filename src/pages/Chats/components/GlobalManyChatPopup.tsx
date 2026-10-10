import { lazy, Suspense } from 'react';
import { useAppStore } from '@/stores/appStore';
import { closeManyChatPopup, useManyChatPopup } from '@/lib/manychatPopup';
import type { ClientHistoryApi } from '@/lib/manychatClientHistory/client';
// Mounted on every page; the modal's code loads when a chat is first opened.
const ClientManyChatModal = lazy(() => import('@/pages/Clients/components/ClientManyChatModal'));

export default function GlobalManyChatPopup({ api }: { api?: ClientHistoryApi }) {
  const target = useManyChatPopup(s => s.target);
  const isAr = useAppStore(s => s.language === 'ar');
  return target ? <Suspense fallback={null}><ClientManyChatModal key={`${target.clientId ?? ''}:${target.contactId}`} clientId={target.clientId ?? undefined}
    contactId={target.contactId} clientName={target.displayName} isAr={isAr} onClose={closeManyChatPopup} api={api} /></Suspense> : null;
}
