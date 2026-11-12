import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { PAGE_GRANTS } from '@/lib/access/pages';
import { CUSTOM_PAGES } from '@/lib/customPages';
import { PM_SECTIONS } from '@/pages/PropertyManagement/sections';
import { IMPORT_COLUMNS, parseCsv } from './csv';
import { BLOCKERS, MARKETING, OCCUPANCY, pmError, READINESS, word } from './labels';
import { isPortalAccount } from './portalAccount';
import type { MyAccess } from '@/lib/access/types';

const catalog = (): Map<string, string> => {
  const keys = new Map<string, string>();
  const dir = 'supabase/migrations/';
  // The property migrations, and the library's, which adds the Papers section's key.
  for (const name of readdirSync(dir).filter((n) => n.includes('property_management') || n.includes('library_reach'))) {
    const sql = readFileSync(dir + name, 'utf8');
    for (const m of sql.matchAll(/\(\s*'(pm\.[a-z_.]+)'\s*,\s*'([a-z_]+)'\s*,/g)) keys.set(m[1] ?? '', m[2] ?? '');
  }
  return keys;
};

describe('property management access', () => {
  it('every section names a page with a key from the catalogue, in the property workspace', () => {
    const keys = catalog();
    for (const s of PM_SECTIONS) {
      const grant = PAGE_GRANTS[s.page];
      expect(grant, s.page).toBeDefined();
      expect(grant?.kind).toBe('property');
      expect(keys.get(grant?.key ?? ''), `${s.page} → ${grant?.key}`).toBe('property');
    }
  });

  it('the workspace row opens for a holder of any section key, and the portal for a portal key', () => {
    const keys = catalog();
    const row = PAGE_GRANTS.property_management;
    const opened = [row?.key, ...(row?.or ?? []).map(([, k]) => k)];
    for (const s of PM_SECTIONS) expect(opened, s.page).toContain(PAGE_GRANTS[s.page]?.key);
    const portal = PAGE_GRANTS.property_portal;
    expect([portal?.key, ...(portal?.or ?? []).map(([, k]) => k)].sort()).toEqual(['pm.portal.contractor', 'pm.portal.owner', 'pm.portal.tenant']);
    for (const k of opened) expect(keys.get(k ?? '')).toBe('property');
  });

  it('every page id has a sidebar entry, and only the workspace and the portal show in the sidebar', () => {
    const ids = ['property_management', 'property_portal', ...PM_SECTIONS.map((s) => s.page)];
    for (const id of ids) expect(CUSTOM_PAGES.find((p) => p.id === id), id).toBeDefined();
    const visible = CUSTOM_PAGES.filter((p) => ids.includes(p.id) && !p.hidden_from_sidebar).map((p) => p.id).sort();
    expect(visible).toEqual(['property_management', 'property_portal']);
  });
});

describe('the portfolio import file', () => {
  it('reads quoted commas, line breaks, a byte order mark and blank lines', () => {
    const rows = parseCsv('﻿key,unit_label,owner_name\r\n"r1","Flat, 3","Ali ""Abu"" Saleh"\n\nr2,"Two\nlines",\n');
    expect(rows).toEqual([{ key: 'r1', unit_label: 'Flat, 3', owner_name: 'Ali "Abu" Saleh' }, { key: 'r2', unit_label: 'Two\nlines' }]);
  });
  it('keeps only the header names it was given, lower-cased', () => {
    expect(parseCsv('Unit_Label,Annual_Rent\nA,1000')).toEqual([{ unit_label: 'A', annual_rent: '1000' }]);
    expect(IMPORT_COLUMNS).toContain('ejar_number');
  });
});

describe('the words', () => {
  it('names every state in both languages and leaves an unknown code as it is', () => {
    for (const words of [OCCUPANCY, READINESS, MARKETING]) for (const [ar, en] of Object.values(words)) { expect(ar).toBeTruthy(); expect(en).toBeTruthy(); }
    expect(word(OCCUPANCY, 'vacant', true)).toBe('شاغرة');
    expect(word(OCCUPANCY, 'something_new', false)).toBe('something_new');
  });
  it('words a refusal, listing what blocks a state change', () => {
    expect(pmError(new Error('state_blocked: not_vacant,keys_not_returned'), false)).toBe(`This state cannot change yet. ${BLOCKERS.not_vacant?.[1]}, ${BLOCKERS.keys_not_returned?.[1]}`);
    expect(pmError(new Error('rent_off: Rent and owner money stay off'), true)).toContain('المحاسب');
    expect(pmError(new Error('a message with no code'), false)).toBe('Could not reach the server. Nothing changed. Try again.');
    expect(pmError(new TypeError('Failed to fetch'), true)).toBe('تعذّر الاتصال. بياناتك لم تتغير. حاول مرة أخرى.');
  });
});

describe('the My portal menu row', () => {
  const person = (isOwner: boolean, permissions: MyAccess['workspaces'][number]['permissions']): MyAccess => ({ user_id: 'u', is_owner: isOwner, kinds: [], model_grants: [],
    workspaces: [{ id: 'w', kind: 'property', name_en: 'Property', name_ar: 'الأملاك', member: true, can_configure: false, permissions }] });
  it('shows for a person who holds a portal through their own roles', () => {
    expect(isPortalAccount(person(false, { 'pm.portal.tenant': 'own' }))).toBe(true);
  });
  it('stays hidden for owners, staff and anyone not loaded yet', () => {
    expect(isPortalAccount(person(true, {}))).toBe(false);
    expect(isPortalAccount(person(false, { 'pm.today.view': 'all', 'pm.properties.view': 'own' }))).toBe(false);
    expect(isPortalAccount(null)).toBe(false);
  });
});
