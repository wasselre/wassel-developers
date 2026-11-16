import { describe, expect, it } from 'vitest';
import { isFlagged, openFlags, settledFlags, type FlaggedProposal } from '../model.ts';

const proposal = (overrides: Partial<FlaggedProposal>): FlaggedProposal => ({ data: {}, status: 'proposed', conflicts: [], ...overrides });

describe('flags another unit answers', () => {
  it('settles "possibly the same plan" once every sheet it cites is excluded', () => {
    // Villa 36's annex drawn twice: sheet 7 cites sheet 36 and the other way round.
    const cite = (page: number) => ({ unit_area: [{ fileId: 'v36', explain: [{ key: 'samePlanAlike', values: { page, area: 127.23 } }] }] });
    const seven = proposal({ data: { unit_plan_ref: 'v36:7' }, conflicts: ['possibly_same_plan'], evidence: cite(36) });
    const sheet36 = proposal({ data: { unit_plan_ref: 'v36:36' }, conflicts: ['possibly_same_plan'], evidence: cite(7) });
    expect(settledFlags(seven, [seven, sheet36])).toEqual([]);
    const excluded = { ...sheet36, status: 'rejected' };
    expect(settledFlags(seven, [seven, excluded])).toEqual(['possibly_same_plan']);
    expect(isFlagged(seven.conflicts, seven.data, settledFlags(seven, [seven, excluded]))).toBe(false);
  });

  it('settles "the same number in two files" once the other file\'s unit is excluded', () => {
    const two = proposal({ data: { unit_number: 3, unit_plan_ref: 'b2:9' }, conflicts: ['number_in_two_files'] });
    const five = proposal({ data: { unit_number: 3, unit_plan_ref: 'b5:8' }, conflicts: ['number_in_two_files'] });
    expect(settledFlags(two, [two, five])).toEqual([]);
    expect(settledFlags(two, [two, { ...five, status: 'rejected' }])).toEqual(['number_in_two_files']);
    // Renumbering the other unit leaves no partner, which answers the flag too.
    expect(settledFlags(two, [two, { ...five, data: { ...five.data, unit_number: 6 } }])).toEqual(['number_in_two_files']);
    expect(settledFlags(two, [two])).toEqual(['number_in_two_files']);
    // One building named still leaves the other unknown, so neither reading answers the flag.
    expect(settledFlags(two, [two, { ...five, data: { ...five.data, building_number: '5' } }])).toEqual([]);
    const buildingTwo = { ...two, data: { ...two.data, building_number: '2' } };
    expect(settledFlags(buildingTwo, [buildingTwo, five])).toEqual([]);
    // Once both carry different buildings, they answer each other's flag.
    const buildingFive = { ...five, data: { ...five.data, building_number: '5' } };
    expect(settledFlags(buildingTwo, [buildingTwo, buildingFive])).toEqual(['number_in_two_files']);
  });

  it('settles "the same number on two sheets" when its partner is excluded or has another floor', () => {
    const ground = proposal({ data: { unit_number: 1, unit_plan_ref: 'b5:4', unit_area: 234.94 }, conflicts: ['number_on_two_sheets'] });
    const typical = proposal({ data: { unit_number: 1, unit_plan_ref: 'b5:8', unit_area: 101 }, conflicts: ['number_on_two_sheets'] });
    expect(settledFlags(ground, [ground, typical])).toEqual([]);
    expect(settledFlags(ground, [ground, { ...typical, status: 'rejected' }])).toEqual(['number_on_two_sheets']);
    expect(settledFlags(ground, [ground, { ...typical, data: { ...typical.data, unit_number: 2 } }])).toEqual(['number_on_two_sheets']);
    const groundFloor = { ...ground, data: { ...ground.data, floor: 'ارضي' } };
    const typicalFloor = { ...typical, data: { ...typical.data, floor: '4' } };
    expect(settledFlags(groundFloor, [groundFloor, typicalFloor])).toEqual(['number_on_two_sheets']);
    // A floor on only one reading does not prove that they are different units.
    expect(settledFlags(groundFloor, [groundFloor, typical])).toEqual([]);
  });

  it('settles "this sheet may show two homes" once a second unit stands on it and this one has its own values', () => {
    // Villa 39's sheet 49: two mirrored annexes measured as one home of 4 bedrooms and 170.65 m².
    const annex = proposal({ data: { unit_plan_ref: 'v39:49', unit_area: 170.65, bedrooms: 4, bathrooms: 2 }, conflicts: ['sheet_may_show_two_homes'] });
    const added = proposal({ data: { unit_plan_ref: 'v39:49' }, conflicts: ['added_by_person'] });
    expect(settledFlags(annex, [annex])).toEqual([]);
    // The second home alone leaves this one with both homes' totals: still a decision.
    expect(settledFlags(annex, [annex, added])).toEqual([]);
    const own = { ...annex, data: { ...annex.data, unit_area: 85.3, bedrooms: 2, bathrooms: 1 }, edits: { unit_area: 85.3, bedrooms: 2, bathrooms: 1 } };
    expect(settledFlags(own, [own, added])).toEqual(['sheet_may_show_two_homes']);
    expect(settledFlags(own, [own, { ...added, status: 'rejected' }])).toEqual([]);
  });

  it('leaves notes out of the flags, and a filled kind settles "kind unknown"', () => {
    expect(openFlags(['unit_listed_on_sheet', 'added_by_person', 'unit_type_unknown'], {})).toEqual(['unit_type_unknown']);
    expect(openFlags(['unit_type_unknown'], { unit_type: 'شقة' })).toEqual([]);
    // A unit that continues on another floor waits for a person.
    expect(openFlags(['unit_continues_on_another_floor'], {})).toEqual(['unit_continues_on_another_floor']);
  });
});
