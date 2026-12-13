import { describe, expect, it } from 'vitest';
import { cleanDesignSettings } from '@/lib/studioDesigner/core';
import { designPlan, missingForDesign } from './designState';
import { getAt, GROUPS, setAt } from './settingsGroups';

const both = { drawn: false, sent: false, off: false, canMake: true, canApprove: true };

describe('one design’s buttons', () => {
  it('has one main button per state: draw, approve, send', () => {
    expect(designPlan({ ...both, step: 'brief' }).main).toBe('draw');
    expect(designPlan({ ...both, step: 'drawing', drawn: true }).main).toBeNull();
    expect(designPlan({ ...both, step: 'review', drawn: true }).main).toBe('approve');
    expect(designPlan({ ...both, step: 'approved', drawn: true }).main).toBe('send');
    expect(designPlan({ ...both, step: 'approved', drawn: true, sent: true }).main).toBeNull();
  });
  it('lists what cannot be used yet with its reason', () => {
    expect(designPlan({ ...both, step: 'brief' }).actions).toEqual({ draw: null, redraw: 'not_drawn', archive: null, send: 'not_approved', approve: 'not_drawn', reopen: 'nothing_to_reopen' });
    expect(designPlan({ ...both, step: 'drawing' }).actions).toEqual({ draw: 'drawing', redraw: 'drawing', archive: 'drawing', send: 'not_approved', approve: 'drawing', reopen: 'nothing_to_reopen' });
    expect(designPlan({ ...both, step: 'approved', drawn: true }).actions).toEqual({ draw: 'approved', redraw: 'approved', archive: null, send: null, approve: 'approved', reopen: null });
    expect(designPlan({ ...both, step: 'review', drawn: true, off: true }).actions).toMatchObject({ redraw: 'off', approve: null });
  });
  it('drops only what the person has no permission for', () => {
    expect(Object.keys(designPlan({ ...both, step: 'review', drawn: true, canApprove: false }).actions)).toEqual(['draw', 'redraw', 'archive', 'send']);
    expect(Object.keys(designPlan({ ...both, step: 'review', drawn: true, canMake: false }).actions)).toEqual(['approve', 'reopen']);
    expect(designPlan({ ...both, step: 'review', drawn: true, canMake: false, canApprove: false })).toEqual({ main: null, actions: {} });
    expect(designPlan({ ...both, step: 'brief', canMake: false }).main).toBeNull();
  });
  it('says what a new design still needs', () => {
    expect([missingForDesign('', ''), missingForDesign('', 'p'), missingForDesign('c', ''), missingForDesign('c', 'p')]).toEqual(['both', 'words', 'profile', null]);
  });
});

describe('a profile’s settings', () => {
  it('keeps the eight groups, and every choice lands on a real setting', () => {
    expect(GROUPS).toHaveLength(8);
    const base = cleanDesignSettings({});
    for (const f of GROUPS.flatMap((g) => g.fields)) {
      expect(getAt(base, f.path), f.path).not.toBeUndefined();
      if (f.kind === 'bool') expect(getAt(cleanDesignSettings(setAt(base, f.path, !getAt(base, f.path))), f.path), f.path).toBe(!getAt(base, f.path));
      // Both ends of a slider are values the builder accepts, so nothing changes behind the person's back.
      if (f.kind === 'pct' || f.kind === 'px') for (const end of [f.min, f.max]) expect(getAt(cleanDesignSettings(setAt(base, f.path, end)), f.path), f.path).toBe(end);
    }
  });
});
