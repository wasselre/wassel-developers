import { Handshake } from 'lucide-react';
import type { CustomPageDef } from '@/lib/customPages';

/**
 * The Brokers workspace's row in the sidebar's page list (src/lib/customPages.ts spreads it, under Sales) and its
 * header title (src/components/layout/Header.tsx). One visible row; its sections open by their own Brokers keys
 * inside the workspace (src/pages/Brokers/sections.ts, PAGE_GRANTS brokers_*).
 */
export type BrokersPageId = 'brokers_workspace';

export const BROKERS_BASE = '/brokers-workspace';

export const BROKERS_CUSTOM_PAGES: CustomPageDef[] = [
  { id: 'brokers_workspace', route: BROKERS_BASE, label_ar: 'الوسطاء', label_en: 'Brokers', icon: Handshake, default_access: 'admin' },
];

/** The title the header shows on every Brokers page. */
export const BROKERS_HEADER = { route: BROKERS_BASE, ar: 'الوسطاء', en: 'Brokers' } as const;
