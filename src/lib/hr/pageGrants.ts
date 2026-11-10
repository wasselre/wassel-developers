import type { PageGrant } from '@/lib/access/pages';

/**
 * HR's pages in PAGE_GRANTS (src/lib/access/pages.ts spreads this object). One entry per
 * line in the pages.ts format, with page ids starting `hr`: check-access parses it.
 * Every key named here must be in the permission catalogue (HR's migrations).
 * The workspace opens for whoever holds one of its sections' keys; Team & Access's holders of
 * Technical's users.invite open it, and its Today, for the access requests HR sends them (docs/hr.md).
 * The People page and its list open for the same keys (R19-U-3).
 */
export const HR_PAGE_GRANTS: Record<string, PageGrant> = {
  hr_workspace: { kind: 'hr', key: 'hr.today.view', or: [['hr', 'hr.people.view'], ['hr', 'hr.people.manage'], ['hr', 'hr.people.sensitive'], ['hr', 'hr.people.health'], ['hr', 'hr.jobs.request'], ['hr', 'hr.jobs.approve'], ['hr', 'hr.cases.manage'], ['hr', 'hr.leave.request'], ['hr', 'hr.time.record'], ['hr', 'hr.availability.view'], ['hr', 'hr.assignments.manage'], ['hr', 'hr.leave.approve'], ['hr', 'hr.leave.validate'], ['hr', 'hr.time.approve'], ['hr', 'hr.paypacks.prepare'], ['hr', 'hr.paypacks.receive'], ['hr', 'hr.settings'], ['hr', 'hr.leave.policies'], ['technical', 'users.invite']] },
  hr_today: { kind: 'hr', key: 'hr.today.view', or: [['technical', 'users.invite']] },
  hr_people: { kind: 'hr', key: 'hr.people.view', or: [['hr', 'hr.people.manage'], ['hr', 'hr.people.sensitive'], ['hr', 'hr.people.health']] },
  hr_jobs: { kind: 'hr', key: 'hr.jobs.request', or: [['hr', 'hr.jobs.approve'], ['hr', 'hr.cases.manage']] },
  hr_my: { kind: 'hr', key: 'hr.leave.request', or: [['hr', 'hr.time.record']] },
  hr_availability: { kind: 'hr', key: 'hr.availability.view', or: [['hr', 'hr.assignments.manage']] },
  hr_time_leave: { kind: 'hr', key: 'hr.leave.approve', or: [['hr', 'hr.leave.validate'], ['hr', 'hr.time.approve']] },
  hr_pay: { kind: 'hr', key: 'hr.paypacks.prepare', or: [['hr', 'hr.paypacks.receive']] },
  hr_access_requests: { kind: 'technical', key: 'users.invite' },
  hr_settings: { kind: 'hr', key: 'hr.settings', or: [['hr', 'hr.leave.policies']] },
};
