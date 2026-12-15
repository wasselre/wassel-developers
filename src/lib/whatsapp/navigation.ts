import { MessageCircle } from 'lucide-react';
import type { CustomPageDef } from '@/lib/customPages';

/**
 * The WhatsApp workspace's row in the sidebar's page list (src/lib/customPages.ts spreads it) and its header title
 * (src/components/layout/Header.tsx). One visible row; its sections open by their own keys inside the workspace
 * (src/pages/WhatsApp/sections.ts, PAGE_GRANTS whatsapp_*).
 */
export type WhatsAppPageId = 'whatsapp_workspace';

export const WHATSAPP_BASE = '/whatsapp-workspace';

export const WHATSAPP_CUSTOM_PAGES: CustomPageDef[] = [
  { id: 'whatsapp_workspace', route: WHATSAPP_BASE, label_ar: 'واتساب', label_en: 'WhatsApp', icon: MessageCircle, default_access: 'admin' },
];

/** The title the header shows on every WhatsApp workspace page. */
export const WHATSAPP_HEADER = { route: WHATSAPP_BASE, ar: 'واتساب', en: 'WhatsApp' } as const;
