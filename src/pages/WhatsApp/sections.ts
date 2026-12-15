/**
 * The WhatsApp workspace's sections (its tabs; owner, 2026-12-15, study part 1). Every entry names its page in
 * PAGE_GRANTS (src/lib/whatsapp/pageGrants.ts, whatsapp_*); scripts/product/check-access.mjs reads this list.
 * `modules` is what the company must have for the section to show at all: any one of them (config/modules.json).
 */
import { Megaphone, MessageCircle, Phone, Settings2, FileText, Workflow, ShieldCheck, Gauge, type LucideIcon } from 'lucide-react';

export interface WhatsAppSection {
  id: string;
  /** The PAGE_GRANTS page that opens this section. */
  page: string;
  label_ar: string;
  label_en: string;
  icon: LucideIcon;
  /** The section shows only when the company has one of these modules. */
  modules: readonly string[];
}

const ANY_LINE = ['whatsapp_line', 'whatsapp_official'] as const;

export const WHATSAPP_SECTIONS: WhatsAppSection[] = [
  { id: 'inbox', page: 'whatsapp_inbox', label_ar: 'المحادثات', label_en: 'Chats', icon: MessageCircle, modules: ANY_LINE },
  // Broadcasts and templates run on official numbers only (Meta's templates).
  { id: 'campaigns', page: 'whatsapp_campaigns', label_ar: 'الحملات', label_en: 'Campaigns', icon: Megaphone, modules: ['whatsapp_official'] },
  { id: 'templates', page: 'whatsapp_templates', label_ar: 'القوالب', label_en: 'Templates', icon: FileText, modules: ['whatsapp_official'] },
  // Who agreed to marketing, who asked to stop, and the start and stop words (both products: stops reach every line).
  { id: 'consent', page: 'whatsapp_consent', label_ar: 'جهات الاتصال والموافقات', label_en: 'Contacts and consent', icon: ShieldCheck, modules: ANY_LINE },
  { id: 'automations', page: 'whatsapp_automations', label_ar: 'الردود الآلية والمساعد', label_en: 'Auto-replies and assistant', icon: Workflow, modules: ['whatsapp_official', 'ai_agent'] },
  { id: 'lines', page: 'whatsapp_lines', label_ar: 'الخطوط', label_en: 'Lines', icon: Phone, modules: ANY_LINE },
  // Seats, Meta's messages per line and category, and the month's estimated Meta cost.
  { id: 'usage', page: 'whatsapp_usage', label_ar: 'الاستهلاك والتكلفة', label_en: 'Usage and costs', icon: Gauge, modules: ANY_LINE },
  { id: 'settings', page: 'whatsapp_settings', label_ar: 'إعدادات المساحة', label_en: 'Workspace settings', icon: Settings2, modules: ANY_LINE },
];

export const WHATSAPP_SECTION_IDS = new Set(WHATSAPP_SECTIONS.map((s) => s.id));

/**
 * Where an old Settings → WhatsApp address (/settings/whatsapp?tab=…&section=…, with the tab aliases made before
 * 17 Nov) opens in the workspace. Other query values (a broadcast's ?template=&lang=, the lines' ?view=) go along.
 */
export function whatsappPathForSettings(search: string): string {
  const params = new URLSearchParams(search);
  const tab = params.get('tab');
  const section = params.get('section');
  params.delete('tab');
  let target = '';
  if (tab === 'lines' || tab === 'numbers' || tab === 'add-line' || tab === 'official' || tab === 'alerts') {
    target = 'lines';
    if (tab !== 'lines' && !section) params.set('section', tab);
  } else if (tab === 'templates' || (tab === 'messages' && section !== 'tags')) {
    target = 'templates';
    params.delete('section');
  } else if (tab === 'tags' || (tab === 'messages' && section === 'tags')) {
    target = 'settings';
    params.delete('section');
  } else if (tab === 'broadcasts') {
    target = 'campaigns';
  } else if (tab === 'flows' || tab === 'ai') {
    target = 'automations';
    params.set('view', tab === 'ai' ? 'assistant' : 'flows');
  }
  const rest = params.toString();
  return `/whatsapp-workspace${target ? `/${target}` : ''}${rest ? `?${rest}` : ''}`;
}
