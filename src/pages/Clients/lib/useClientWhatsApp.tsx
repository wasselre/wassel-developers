import { useMemo, useState, type ReactNode } from 'react';
import { useAppStore } from '@/stores/appStore';
import ClientManyChatModal from '../components/ClientManyChatModal';
import { resolveClientSlugs, recordToPickedClient } from '@/pages/Chats/components/ClientPicker';

interface ClientWhatsApp {
  /** Open the client's ManyChat conversation in a read-only popup. Replies are
   *  sent from ManyChat (the popup links there), not from the app. */
  openWhatsApp: (clientId: string, phone: string | null) => void;
  /** Render this once in the consumer — the chat popup. */
  whatsAppModals: ReactNode;
}

/**
 * Shared WhatsApp launcher for the client surfaces (Client 360 header, client
 * lists, My Work): the client's ManyChat history, read-only, with an
 * "Open in ManyChat" action for replying.
 */
export function useClientWhatsApp(): ClientWhatsApp {
  const models = useAppStore((s) => s.models);
  const records = useAppStore((s) => s.records);
  const isAr = useAppStore((s) => s.language === 'ar');
  const clientsModel = useMemo(() => models.find((m) => m.name === 'clients') ?? null, [models]);
  const [history, setHistory] = useState<{ clientId: string; name: string | null } | null>(null);

  const clientName = (clientId: string): string | null => {
    const clientRec = clientsModel ? (records[clientsModel.id] ?? []).find((r) => r.id === clientId) ?? null : null;
    return clientRec ? recordToPickedClient(clientRec, resolveClientSlugs(clientsModel ?? undefined), isAr).name || null : null;
  };

  const openWhatsApp = (clientId: string) => setHistory({ clientId, name: clientName(clientId) });

  const whatsAppModals = history
    ? <ClientManyChatModal clientId={history.clientId} clientName={history.name} isAr={isAr} onClose={() => setHistory(null)} />
    : null;

  return { openWhatsApp, whatsAppModals };
}
