import type { PageGrant } from '@/lib/access/pages';

/**
 * The WhatsApp workspace's pages in PAGE_GRANTS (src/lib/access/pages.ts spreads this object). One entry per line in
 * the pages.ts format, with page ids starting `whatsapp`: check-access parses it. The keys are the ones migration
 * 20261218400000_whatsapp_workspace.sql moved here; connecting and pairing lines stays Technical `connections.manage`.
 * The workspace opens for whoever holds one of its sections' keys (docs/whatsapp/workspace.md).
 */
export const WHATSAPP_PAGE_GRANTS: Record<string, PageGrant> = {
  whatsapp_workspace: { kind: 'whatsapp', key: 'whatsapp.inbox.view', or: [['whatsapp', 'whatsapp.broadcasts.view'], ['whatsapp', 'whatsapp.broadcasts.send'], ['whatsapp', 'whatsapp.templates.manage'], ['whatsapp', 'whatsapp.automations.view'], ['whatsapp', 'whatsapp.automations.manage'], ['whatsapp', 'whatsapp.assistant.view'], ['technical', 'connections.manage'], ['whatsapp', 'whatsapp.lines.assign'], ['whatsapp', 'whatsapp.lines.order'], ['whatsapp', 'whatsapp.lines.cancel'], ['whatsapp', 'whatsapp.usage.view'], ['whatsapp', 'whatsapp.official.connect'], ['whatsapp', 'whatsapp.lines.profile'], ['whatsapp', 'whatsapp.alerts.recipients'], ['whatsapp', 'whatsapp.tags.manage'], ['whatsapp', 'whatsapp.consent.view'], ['whatsapp', 'whatsapp.consent.manage'], ['whatsapp', 'workspace.settings.view']] },
  whatsapp_inbox: { kind: 'whatsapp', key: 'whatsapp.inbox.view' },
  whatsapp_campaigns: { kind: 'whatsapp', key: 'whatsapp.broadcasts.view', or: [['whatsapp', 'whatsapp.broadcasts.send']] },
  whatsapp_templates: { kind: 'whatsapp', key: 'whatsapp.templates.manage' },
  whatsapp_consent: { kind: 'whatsapp', key: 'whatsapp.consent.view', or: [['whatsapp', 'whatsapp.consent.manage']] },
  whatsapp_usage: { kind: 'whatsapp', key: 'whatsapp.usage.view' },
  whatsapp_automations: { kind: 'whatsapp', key: 'whatsapp.automations.view', or: [['whatsapp', 'whatsapp.automations.manage'], ['whatsapp', 'whatsapp.assistant.view']] },
  whatsapp_lines: { kind: 'technical', key: 'connections.manage', or: [['whatsapp', 'whatsapp.lines.assign'], ['whatsapp', 'whatsapp.lines.order'], ['whatsapp', 'whatsapp.lines.cancel'], ['whatsapp', 'whatsapp.usage.view'], ['whatsapp', 'whatsapp.official.connect'], ['whatsapp', 'whatsapp.lines.profile'], ['whatsapp', 'whatsapp.alerts.recipients']] },
  whatsapp_settings: { kind: 'whatsapp', key: 'whatsapp.tags.manage', or: [['whatsapp', 'workspace.settings.view']] },
};
