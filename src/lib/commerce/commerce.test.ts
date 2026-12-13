import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { workspacePageGrant } from '@/lib/access/pages';
import { scopeFor } from '@/lib/access/useAccess';
import type { GrantScope, MyAccess } from '@/lib/access/types';
import { DEFAULT_SALES_PROCESS, getOutcomeConfig } from '@/lib/salesProcess/config';
import { OUTCOME_CATALOG } from '@/lib/salesProcess/outcomes';
import { processOfTaskType } from '@/lib/salesProcess/processes';
import { eventLabel } from '@/lib/deals/deals';
import { commerceError } from './errors';
import { daysText, dayText, instalmentsText, percent, sar } from './format';

const access = (permissions: Record<string, GrantScope>, brokers: Record<string, GrantScope> = {}): MyAccess => ({
  user_id: 'u', is_owner: false,
  workspaces: [
    { id: 's', kind: 'sales', name_en: '', name_ar: '', member: true, can_configure: false, permissions },
    { id: 'b', kind: 'brokers', name_en: '', name_ar: '', member: true, can_configure: false, permissions: brokers },
  ],
});

describe('page access', () => {
  it('opens each tab with its own permission, whatever the scope', () => {
    expect(workspacePageGrant(access({}, { 'brokerage.directory.view': 'all' }), 'brokers_directory')).toBe(true);
    expect(workspacePageGrant(access({}, { 'brokerage.registrations.view': 'own' }), 'brokers_registrations')).toBe(true);
    expect(workspacePageGrant(access({}, { 'brokerage.registrations.review': 'all' }), 'brokers_requests')).toBe(true);
    expect(workspacePageGrant(access({}, { 'brokerage.portal.view': 'all' }), 'brokers_portal')).toBe(true);
    expect(workspacePageGrant(access({}, { 'brokerage.commissions.view': 'team' }), 'brokers_commissions')).toBe(true);
    expect(workspacePageGrant(access({}, { 'brokerage.settings': 'all' }), 'brokers_rules')).toBe(true);
    expect(workspacePageGrant(access({ 'collections.view': 'own' }), 'sw_collections')).toBe(true);
  });
  it('opens the Brokers workspace for any of its sections, and nothing on another permission', () => {
    for (const key of ['brokerage.directory.view', 'brokerage.registrations.view', 'brokerage.registrations.review', 'brokerage.portal.view', 'brokerage.commissions.view', 'brokerage.settings']) {
      expect(workspacePageGrant(access({}, { [key]: 'own' }), 'brokers_workspace'), key).toBe(true);
    }
    const me = access({ 'clients.view': 'all', 'reservations.manage': 'all', 'workspace.settings.manage': 'all', 'collections.view': 'all' }, { 'workspace.roles.manage': 'all' });
    for (const page of ['brokers_workspace', 'brokers_directory', 'brokers_registrations', 'brokers_commissions', 'brokers_rules']) expect(workspacePageGrant(me, page), page).toBe(false);
    expect(workspacePageGrant(access({ 'clients.view': 'all' }), 'sw_collections')).toBe(false);
  });
  it('answers an old Sales broker key from its Brokers key, and the other way round, as the database does', () => {
    expect(scopeFor(access({}, { 'brokerage.commissions.view': 'team' }), 'sales', 'commissions.view')).toBe('team');
    expect(scopeFor(access({ 'brokers.view': 'all' }), 'brokers', 'brokerage.directory.view')).toBe('all');
    expect(scopeFor(access({}, { 'brokerage.directory.view': 'all' }), 'sales', 'collections.view')).toBe('none');
  });
});

describe('refusals in the person’s language', () => {
  it('words a known code and keeps the English when asked', () => {
    expect(commerceError(new Error('commission_state: Only a pending commission can be approved'), true)).toBe('لا يمكن تنفيذ هذا الإجراء في حالة العمولة الحالية.');
    expect(commerceError(new Error('permission_required: commissions.pay'), false)).toBe('You do not have permission for this.');
  });
  it('carries the database’s figures', () => {
    expect(commerceError(new Error('schedule_total: The instalments add up to 100, and the deal needs 980000.50'), false)).toBe('The instalments add up to 100, and the deal needs 980000.50.');
    expect(commerceError(new Error('payment_over: The payment is more than what is left on this instalment (2500)'), true)).toContain('2500');
  });
  it('never rewrites a message it does not know', () => {
    expect(commerceError(new Error('Something else: broke'), true)).toBe('Something else: broke');
    expect(commerceError('plain text', false)).toBe('plain text');
  });
});

describe('display', () => {
  it('shows amounts as they came, with halalas only when there are some', () => {
    expect(sar(1250000, false)).toBe('SAR\u00a01,250,000.00');
    expect(sar('85714.28', false)).toBe('SAR\u00a085,714.28');
    expect(sar(20000, true)).toBe('\u2067\u206620,000.00\u2069\u00a0ر.س\u061c\u2069');
    for (const missing of [null, undefined, '', 'x']) expect(sar(missing, false)).toBe('—');
    expect(percent(2.75, false)).toBe('2.75%');
    expect(percent(null, false)).toBe('—');
  });
  it('reads a stored day in Riyadh, so it never slips', () => {
    expect(dayText('2026-11-05', false)).toBe('5 Nov 2026');
    expect(dayText(null, false)).toBe('—');
  });
  it('counts in Arabic', () => {
    expect(daysText(1, true)).toBe('يوم واحد');
    expect(daysText(2, true)).toBe('يومان');
    expect(daysText(5, true)).toBe('5 أيام');
    expect(daysText(15, true)).toBe('15 يوماً');
    expect(daysText(2, false)).toBe('2 days');
    expect(instalmentsText(1, true)).toBe('دفعة واحدة');
    expect(instalmentsText(11, true)).toBe('11 دفعة');
    expect(instalmentsText(1, false)).toBe('1 instalment');
  });
});

describe('the collection follow-up in the catalogue', () => {
  const type = 'instalment_collection_follow_up' as const;
  const t = DEFAULT_SALES_PROCESS.followup_types.find((x) => x.type === type)!;
  const migration = readFileSync(join('supabase/migrations', readdirSync('supabase/migrations').find((f) => f.endsWith('_collection_reminders.sql'))!), 'utf8');
  const seeded = JSON.parse(migration.split('$type$')[1]!) as typeof t;

  it('is the same in the code and in the migration', () => {
    expect(seeded.allowed_outcomes.map((o) => o.value)).toEqual(t.allowed_outcomes.map((o) => o.value));
    expect(seeded.label_ar).toBe(t.label_ar);
    expect(seeded.objective_en).toBe(t.objective_en);
    expect(seeded.allowed_outcomes).toEqual(t.allowed_outcomes);
  });
  it('belongs to the reservation process and to no stage, so a closed stage stays closed', () => {
    expect(processOfTaskType(type)).toBe('reservation');
    expect(DEFAULT_SALES_PROCESS.stages.some((s) => (s.followup_types as string[]).includes(type))).toBe(false);
  });
  it('leaves the client’s status alone and has labels for its outcomes', () => {
    for (const o of t.allowed_outcomes) {
      expect(o.client_update_preview, o.value).toBeUndefined();
      expect(OUTCOME_CATALOG.some((x) => x.value === o.value), o.value).toBe(true);
    }
    expect(getOutcomeConfig(type, 'instalment_paid_reported')).toMatchObject({ waiting: 'existing_work' });
  });
});

describe('the deal timeline', () => {
  it('names every step these features write, in both languages', () => {
    for (const action of ['schedule_saved', 'payment_recorded', 'payment_voided', 'instalment_waived', 'instalment_unwaived']) {
      expect(eventLabel(action, true), action).not.toBe('تحديث على الحجز');
      expect(eventLabel(action, false), action).not.toBe('Reservation updated');
    }
  });
});

describe('the migrations', () => {
  const files = readdirSync('supabase/migrations').filter((f) => f.startsWith('20261102200'));
  const text = files.map((f) => readFileSync(join('supabase/migrations', f), 'utf8')).join('\n');
  it('are the three of this feature, and schedule nothing', () => {
    expect(files.length).toBeGreaterThanOrEqual(3);
    expect(text).not.toMatch(/cron\.schedule/);
  });
  it('refuse only with WS codes and never with a retried one', () => {
    const codes = [...text.matchAll(/ERRCODE\s*=\s*'([^']+)'/g)].map((m) => m[1]);
    expect(codes.length).toBeGreaterThan(20);
    for (const code of codes) expect(code).toMatch(/^WS4\d\d$/);
    expect(text).not.toMatch(/40001|40P01/);
  });
  it('keep money in numeric columns and every moment with its zone', () => {
    expect(text).toMatch(/amount numeric\(14,2\) NOT NULL/);
    expect(text).not.toMatch(/^\s+\w+ timestamp(?!tz)\b/m);
    expect(text).not.toMatch(/\bfloat|double precision/i);
  });
});
