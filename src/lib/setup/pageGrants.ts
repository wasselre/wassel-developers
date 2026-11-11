import type { PageGrant } from '@/lib/access/pages';

export const SETUP_PAGE_GRANTS: Record<string, PageGrant> = {
  setup: { kind: 'system', key: 'setup.view' },
};
