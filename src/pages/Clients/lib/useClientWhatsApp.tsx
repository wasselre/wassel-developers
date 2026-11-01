import { useCallback } from 'react';
import { useAppStore } from '@/stores/appStore';
import { openChatPopup } from '@/lib/chatPopup';
import { whenModelsReady } from '@/lib/bootReadiness';
import type { AppRecord } from '@/types';

const idOf = (v: unknown): string => String(Array.isArray(v) ? v[0] ?? '' : v ?? '');

/** The client's latest sales-line conversation (never a group), if there is one. */
export function latestClientChat(chats: AppRecord[], clientId: string): AppRecord | null {
  return chats
    .filter((r) => idOf(r.data.client_link) === clientId && r.data.kind !== 'group')
    .sort((a, b) => String(b.data.last_message_at ?? '').localeCompare(String(a.data.last_message_at ?? '')))[0] ?? null;
}

interface ClientWhatsApp {
  /** Open the client's conversation in the chat pop-up, or the composer when
   *  there is no conversation with them yet. */
  openWhatsApp: (clientId: string, phone: string | null) => void;
}

/** Shared WhatsApp launcher for the client surfaces (Client 360 header, client lists, My Work). */
export function useClientWhatsApp(): ClientWhatsApp {
  const openChatComposer = useAppStore((s) => s.openChatComposer);
  const openWhatsApp = useCallback((clientId: string, phone: string | null) => {
    // The chats may still be loading: not loaded yet is not "no conversation".
    void whenModelsReady(['chats']).then(() => {
      const { models, records } = useAppStore.getState();
      const chatsModel = models.find((m) => m.name === 'chats');
      const chat = chatsModel ? latestClientChat(records[chatsModel.id] ?? [], clientId) : null;
      if (chat) openChatPopup(chat.id);
      else openChatComposer({ phone: phone ?? undefined, clientRecordId: clientId });
    });
  }, [openChatComposer]);
  return { openWhatsApp };
}
