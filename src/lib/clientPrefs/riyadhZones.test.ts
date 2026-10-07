import { describe, expect, it } from 'vitest';
import { RIYADH_ZONES, readRiyadhZone, setRiyadhZone } from './riyadhZones';
import { draftToMatchRequirements } from '@/lib/matching/requirements';

describe('Booking call Riyadh areas', () => {
  it('offers only the four requested cardinal areas', () => {
    expect(RIYADH_ZONES).toEqual(['north', 'east', 'south', 'west']);
    expect(readRiyadhZone({ riyadh_zone: 'southwest' })).toBe('');
  });
  it('changes and clears the area without discarding detailed location', () => {
    const saved = { city: ['riyadh'], district: ['district'], other: true };
    const north = setRiyadhZone(saved, 'north');
    expect(readRiyadhZone(north)).toBe('north');
    expect(setRiyadhZone(north, '')).toEqual(saved);
    expect(saved).not.toHaveProperty('riyadh_zone');
  });
  it('sends a selected area to the existing matcher', () => {
    expect(draftToMatchRequirements({ clientsModel: null, prefDraft: { location: setRiyadhZone(null, 'east') }, savedClientData: null })).toMatchObject({ city: 'Riyadh', cities: ['Riyadh'], zone: 'east' });
  });
  it('retains the quick area when the detailed picker rebuilds its city value', () => {
    const saved = { riyadh_zone: 'west', city: ['old'], district: ['old-district'] };
    expect(setRiyadhZone({ city: ['riyadh'] }, readRiyadhZone(saved))).toEqual({ city: ['riyadh'], riyadh_zone: 'west' });
  });
  it('does not resurrect the saved area when the draft clears it', () => {
    expect(draftToMatchRequirements({ clientsModel: null, prefDraft: { location: {} }, savedClientData: { location: { riyadh_zone: 'north' } } })).not.toHaveProperty('zone');
  });
  it('keeps advanced district requirements alongside the broad area', () => {
    expect(draftToMatchRequirements({ clientsModel: null, prefDraft: { location: { riyadh_zone: 'north' }, location_items: [{ kind: 'district', district_id: 'd', district_label: 'الملقا' }] }, savedClientData: null })).toMatchObject({ zone: 'north', district_ids: ['d'], districts: ['الملقا'] });
  });
});
