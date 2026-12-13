import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { RELATIONSHIPS, linkedClientLabel, notThere, personRefusal, relationshipLabel, type LinkedTo } from './linkedPeople';

const sql = readFileSync('supabase/migrations/20261216125000_client_people.sql', 'utf8');
const to: LinkedTo = { person_id: 'p', name: 'Synthetic', relationship: 'wife', client_id: 'c', client_name: null, owner_name_ar: 'نورة', owner_name_en: 'Nora', can_open: false, has_profile: false };

describe('people linked to a client', () => {
  it('offers the relationships the database accepts, each named in both languages', () => {
    const accepted = [...sql.matchAll(/relationship IN \(([^)]+)\)|rel NOT IN \(([^)]+)\)/g)].map((m) => (m[1] ?? m[2])!.split(', ').map((word) => word.slice(1, -1)));
    expect(accepted).toEqual([[...RELATIONSHIPS], [...RELATIONSHIPS]]);
    for (const value of RELATIONSHIPS) { expect(relationshipLabel(value, true)).toMatch(/[\u0600-\u06ff]/); expect(relationshipLabel(value, false)).toMatch(/^[a-z ]+$/); }
  });

  it('who may not see the client reads the employee, never a name of the client', () => {
    expect(linkedClientLabel({ ...to, client_name: 'Client' }, false)).toBe('Client');
    expect([linkedClientLabel(to, true), linkedClientLabel(to, false)]).toEqual(['عميل لدى نورة', 'a client of Nora']);
    expect(linkedClientLabel({ ...to, owner_name_en: null }, false)).toBe('a client without an owner');
  });

  it('every refusal of the section has its own words, and anything else has none', () => {
    const from = sql.indexOf('CREATE FUNCTION public.app_client_person_save'), raised = [...sql.slice(from, sql.indexOf('CREATE FUNCTION public.app_linked_person')).matchAll(/RAISE EXCEPTION '((?:[^']|'')+)'/g)].map((m) => m[1]!.replace(/''/g, "'"));
    // The form itself stops an empty name, a missing relationship and a missing id.
    const form = ['The person has no id', "Enter the person's name", 'Choose the relationship'];
    expect(raised.filter((message) => !personRefusal(new Error(message), true))).toEqual(form);
    for (const message of raised.filter((m) => !form.includes(m))) expect(personRefusal(new Error(message), false)).not.toBe(message);
    expect(personRefusal(new Error('connection reset'), true)).toBeNull();
  });

  it('knows a company whose database has no such section yet', () => {
    expect(notThere(new Error('Could not find the function public.app_client_people(p_client) in the schema cache'))).toBe(true);
    expect(notThere(new Error('You cannot see this client'))).toBe(false);
  });
});
