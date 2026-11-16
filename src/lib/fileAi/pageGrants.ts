import type { PageGrant } from '@/lib/access/pages';

/**
 * Settings → File AI (Sales V1 S5): its own keys, seeded to the roles that review file AI today
 * (migration 20261116500000). src/lib/access/pages.ts spreads this list (...FILE_AI_PAGE_GRANTS).
 */
export const FILE_AI_PAGE_GRANTS: Record<string, PageGrant> = {
  settings_file_ai: { kind: 'technical', key: 'files.ai_settings_view', or: [['technical', 'files.ai_settings_manage']] },
};
