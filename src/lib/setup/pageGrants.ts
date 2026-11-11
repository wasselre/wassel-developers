import type { PageGrant } from '@/lib/access/pages';

export const SETUP_PAGE_GRANTS: Record<string, PageGrant> = {
  setup: { kind: 'any', key: 'setup.view', or: [['technical', 'company.profile.manage'], ['technical', 'users.invite']] },
};
