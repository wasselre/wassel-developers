import { describe, expect, it } from 'vitest';
import {
  AREA_RULES_VERSION,
  areaSourceSelectionKey,
  collectAreaSources,
  createDefaultAreaRules,
  evaluateAreaFormula,
  evaluateAreaRules,
  mergeManualOverrides,
  parseAreaFormula,
  pricePerSquareMeter,
  selectedAreaSource,
  selectPriceBasis,
  validateSquareMeters,
  type AreaReading,
  type ProjectAreaRules,
  type RoomMeasurement,
} from '../areas.ts';

const reading = (overrides: Partial<AreaReading>): AreaReading => ({
  id: 'reading-1',
  unitId: 'unit-a',
  kind: 'built_up',
  scope: 'unit',
  method: 'stated',
  value: 200,
  printed: '200 متر مربع',
  fileId: 'file-1',
  page: 3,
  box: { x0: 1, y0: 2, x1: 30, y1: 12 },
  evidence: [],
  ...overrides,
});

const room = (overrides: Partial<RoomMeasurement> = {}): RoomMeasurement => ({
  id: 'room-1',
  unitId: 'unit-a',
  variable: 'bedroom_1',
  floor: 'ارضي',
  roomKey: '17',
  label: 'BEDROOM',
  statedWidthM: 4,
  statedDepthM: 5,
  statedAreaM2: 20,
  measuredAreaM2: 19.6,
  measuredApproximate: true,
  trusted: true,
  indoorSumEligible: true,
  fileId: 'file-1',
  page: 3,
  measuredPageExtents: { x0: 20, y0: 20, x1: 200, y1: 220 },
  evidence: [],
  ...overrides,
});

const legacy = (unitArea: number | null = 180) => ({ unitId: 'unit-a', unitArea });

describe('defaults and independent source mapping', () => {
  it('preserves legacy unit_area without inventing private/shared semantics', () => {
    const defaults = createDefaultAreaRules();
    expect(defaults.version).toBe(AREA_RULES_VERSION);
    expect(evaluateAreaRules(defaults, legacy()).values).toEqual({
      total_area: 180,
      private_area: null,
      shared_area: null,
    });
    const result = evaluateAreaRules(defaults, legacy(null));
    expect(result.values.total_area).toBeNull();
    expect(result.problems.some((problem) => problem.code === 'missing_input')).toBe(true);
  });

  it('maps stable kinds for the owning unit and ignores other units and scopes', () => {
    const snapshot = collectAreaSources({
      ...legacy(),
      readings: [
        reading({ id: 'one' }),
        reading({ id: 'other-unit', unitId: 'unit-b', value: 900 }),
        reading({ id: 'floor', scope: 'floor', value: 600 }),
        reading({ id: 'private', kind: 'registered_private_area', value: 150 }),
      ],
    });
    expect(snapshot.values.built_up).toBe(200);
    expect(snapshot.values.registered_private_area).toBe(150);
    expect(snapshot.readingIds.built_up).toEqual(['one']);
  });

  it('retains equal duplicate evidence but never silently picks conflicting readings', () => {
    const equal = collectAreaSources({
      ...legacy(),
      readings: [reading({ id: 'first' }), reading({ id: 'second', page: 4 })],
    });
    expect(equal.values.built_up).toBe(200);
    expect(equal.readingIds.built_up).toEqual(['first', 'second']);
    const conflict = collectAreaSources({
      ...legacy(),
      readings: [reading({ id: 'first' }), reading({ id: 'second', value: 201 })],
    });
    expect(conflict.values.built_up).toBeNull();
    expect(conflict.problems[0]?.code).toBe('ambiguous_source');
  });

  it('keeps printed room dimensions separate from approximate grid measurements', () => {
    const snapshot = collectAreaSources({
      ...legacy(),
      rooms: [
        room(),
        room({ id: 'room-2', variable: 'kitchen', statedWidthM: 3, statedDepthM: 4, statedAreaM2: 12, measuredAreaM2: 11.5 }),
        room({ id: 'room-other', unitId: 'unit-b', statedAreaM2: 100, measuredAreaM2: 100 }),
      ],
    });
    expect(snapshot.values.room_stated_area).toBe(32);
    expect(snapshot.values.room_measured_area).toBe(31.1);
  });
});

describe('formula parsing, dependency order and errors', () => {
  it('parses arithmetic safely and lists semantic dependencies once', () => {
    const parsed = parseAreaFormula(' (private_area + shared_area) * 1 + unit_area - unit_area ');
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.dependencies).toEqual(['private_area', 'shared_area', 'unit_area']);
    expect(parseAreaFormula('unit_area; globalThis.process').ok).toBe(false);
    expect(parseAreaFormula('unit_area ** 2').ok).toBe(false);
    expect(parseAreaFormula('').ok).toBe(false);
  });

  it('evaluates dependent outputs regardless of their configuration order', () => {
    const rules: ProjectAreaRules = {
      version: 1,
      priceBasis: 'total_area',
      outputs: {
        total_area: { mode: 'formula', formula: 'private_area + shared_area' },
        private_area: { mode: 'source', source: 'registered_private_area' },
        shared_area: { mode: 'formula', formula: '(registered_unit_area - private_area) / 2 + 10' },
      },
    };
    const result = evaluateAreaRules(rules, {
      ...legacy(null),
      readings: [
        reading({ kind: 'registered_unit_area', value: 220 }),
        reading({ kind: 'registered_private_area', value: 150 }),
      ],
    });
    expect(result.values).toEqual({ total_area: 195, private_area: 150, shared_area: 45 });
    expect(result.outputs.total_area).toMatchObject({ method: 'formula', source: null, value: 195 });
    expect(result.outputs.private_area).toMatchObject({ method: 'source', source: 'registered_private_area', value: 150 });
  });

  it('reports direct and indirect cycles as unresolved', () => {
    const direct = evaluateAreaRules({
      ...createDefaultAreaRules(),
      outputs: {
        total_area: { mode: 'formula', formula: 'total_area + 1' },
        private_area: { mode: 'formula', formula: 'shared_area' },
        shared_area: { mode: 'formula', formula: 'private_area' },
      },
    }, legacy());
    expect(direct.values).toEqual({ total_area: null, private_area: null, shared_area: null });
    expect(direct.problems.filter((problem) => problem.code === 'circular_formula')).toHaveLength(2);
  });

  it('propagates null and preserves zero as a real input', () => {
    const missing = evaluateAreaRules({
      ...createDefaultAreaRules(),
      outputs: {
        total_area: { mode: 'formula', formula: 'private_area + shared_area' },
        private_area: { mode: 'manual', value: null },
        shared_area: { mode: 'manual', value: 20 },
      },
    }, legacy());
    expect(missing.values.total_area).toBeNull();
    const zero = evaluateAreaRules({
      ...createDefaultAreaRules(),
      outputs: {
        total_area: { mode: 'formula', formula: 'private_area + shared_area' },
        private_area: { mode: 'manual', value: 0 },
        shared_area: { mode: 'manual', value: 0 },
      },
    }, legacy());
    expect(zero.values.total_area).toBe(0);
  });

  it('rejects unknown names, division by zero, negative and non-finite arithmetic', () => {
    const values = { unit_area: 10, private_area: 0, shared_area: null };
    const evaluate = (formula: string): string | null => {
      const parsed = parseAreaFormula(formula);
      if (!parsed.ok) return parsed.problem.code;
      return evaluateAreaFormula(parsed.expression, values).problems[0]?.code ?? null;
    };
    expect(evaluate('unknown_area + 1')).toBe('unknown_identifier');
    expect(evaluate('unit_area / private_area')).toBe('division_by_zero');
    expect(evaluate('0 / 0')).toBe('division_by_zero');
    expect(evaluate('private_area - unit_area')).toBe('negative_result');
    expect(evaluate('1e309')).toBe('invalid_formula');
    expect(evaluate('unit_area + shared_area')).toBe('missing_input');
  });

  it('rejects canonical outputs masquerading as raw sources', () => {
    const result = evaluateAreaRules({
      ...createDefaultAreaRules(),
      outputs: {
        ...createDefaultAreaRules().outputs,
        total_area: { mode: 'source', source: 'total_area' } as unknown as ProjectAreaRules['outputs']['total_area'],
      },
    }, legacy());
    expect(result.values.total_area).toBeNull();
    expect(result.problems.some((problem) => problem.code === 'unknown_source')).toBe(true);
  });
});

describe('strict numeric validation and provenance', () => {
  it('accepts only finite nonnegative numbers, without coercion', () => {
    expect(validateSquareMeters(0)).toBeNull();
    expect(validateSquareMeters(1.25)).toBeNull();
    for (const value of [null, undefined, '120', NaN, Infinity, -Infinity, -0.01]) {
      expect(validateSquareMeters(value)?.code).toBe('invalid_number');
    }
  });

  it('invalidates negative manual values and invalid raw legacy values', () => {
    const manual = evaluateAreaRules({
      ...createDefaultAreaRules(),
      outputs: { ...createDefaultAreaRules().outputs, private_area: { mode: 'manual', value: -1 } },
    }, legacy());
    expect(manual.values.private_area).toBeNull();
    expect(manual.problems.some((problem) => problem.code === 'invalid_number' && problem.output === 'private_area')).toBe(true);
    const raw = evaluateAreaRules(createDefaultAreaRules(), legacy(NaN));
    expect(raw.values.total_area).toBeNull();
    expect(raw.problems.some((problem) => problem.code === 'invalid_number')).toBe(true);
  });

  it('distinguishes selected readings and manual values from calculated formulas', () => {
    const rules: ProjectAreaRules = {
      version: 1,
      priceBasis: 'total_area',
      outputs: {
        total_area: { mode: 'formula', formula: 'private_area + unit_area' },
        private_area: { mode: 'manual', value: 20 },
        shared_area: { mode: 'source', source: 'registered_common_area' },
      },
    };
    const result = evaluateAreaRules(rules, {
      ...legacy(),
      readings: [reading({ id: 'common', kind: 'registered_common_area', value: 30 })],
    });
    expect(result.outputs.total_area).toMatchObject({ value: 200, method: 'formula', source: null, readingIds: [] });
    expect(result.outputs.private_area).toMatchObject({ value: 20, method: 'manual', source: null });
    expect(result.outputs.shared_area).toMatchObject({ value: 30, method: 'source', source: 'registered_common_area', readingIds: ['common'] });
  });

  it('does not let a missing or invalid room sum silently become zero', () => {
    const missing = collectAreaSources({ ...legacy(), rooms: [room({ statedAreaM2: null })] });
    expect(missing.values.room_stated_area).toBeNull();
    const invalid = collectAreaSources({ ...legacy(), rooms: [room({ statedAreaM2: -4 })] });
    expect(invalid.values.room_stated_area).toBeNull();
    expect(invalid.problems[0]?.code).toBe('invalid_number');
  });
});

describe('selected source rules and provenance', () => {
  it('filters direct readings by stated/measured method and unit/plot scope', () => {
    const readings = [
      reading({ id: 'stated-unit', value: 200 }),
      reading({ id: 'measured-unit', method: 'measured', value: 194 }),
      reading({ id: 'stated-plot', scope: 'plot', value: 500 }),
      reading({ id: 'irrelevant-conflict', method: 'manual', value: 999 }),
    ];
    const rules = (method: 'stated' | 'measured', scope: 'unit' | 'plot'): ProjectAreaRules => ({
      ...createDefaultAreaRules(),
      outputs: {
        total_area: { mode: 'source', source: 'built_up', method, scope },
        private_area: { mode: 'manual', value: null },
        shared_area: { mode: 'manual', value: null },
      },
    });
    const stated = evaluateAreaRules(rules('stated', 'unit'), { ...legacy(null), readings });
    expect(stated.values.total_area).toBe(200);
    expect(stated.outputs.total_area).toMatchObject({
      source: 'built_up', sourceMethod: 'stated', sourceScope: 'unit', readingIds: ['stated-unit'],
    });
    const measured = evaluateAreaRules(rules('measured', 'unit'), { ...legacy(null), readings });
    expect(measured.values.total_area).toBe(194);
    expect(measured.outputs.total_area.readingIds).toEqual(['measured-unit']);
    const plot = evaluateAreaRules(rules('stated', 'plot'), { ...legacy(null), readings });
    expect(plot.values.total_area).toBe(500);
    expect(plot.outputs.total_area.sourceScope).toBe('plot');
  });

  it('ignores conflicts outside an explicit selection but reports invalid selected readings', () => {
    const rule: ProjectAreaRules['outputs']['total_area'] = {
      mode: 'source', source: 'built_up', method: 'stated', scope: 'unit',
    };
    const rules: ProjectAreaRules = {
      ...createDefaultAreaRules(),
      outputs: { ...createDefaultAreaRules().outputs, total_area: rule },
    };
    const result = evaluateAreaRules(rules, {
      ...legacy(null),
      readings: [
        reading({ id: 'selected', value: 200 }),
        reading({ id: 'other-a', scope: 'plot', value: 500 }),
        reading({ id: 'other-b', scope: 'plot', value: 501 }),
      ],
    });
    expect(result.values.total_area).toBe(200);
    expect(result.problems.filter((problem) => problem.reference?.includes('built_up'))).toEqual([]);
    const invalid = evaluateAreaRules(rules, {
      ...legacy(null), readings: [reading({ id: 'bad', value: NaN })],
    });
    expect(invalid.values.total_area).toBeNull();
    expect(invalid.problems.some((problem) => problem.code === 'invalid_number')).toBe(true);
    expect(invalid.problems.some((problem) => problem.code === 'ambiguous_source')).toBe(true);
  });

  it('distinguishes an unfiltered method-only rule from the legacy unit default', () => {
    const rules = (total_area: ProjectAreaRules['outputs']['total_area']): ProjectAreaRules => ({
      ...createDefaultAreaRules(),
      outputs: { ...createDefaultAreaRules().outputs, total_area },
    });
    const input = { ...legacy(null), readings: [reading({ id: 'plot', scope: 'plot', method: 'stated', value: 500 })] };
    const anyScope = evaluateAreaRules(rules({ mode: 'source', source: 'built_up', method: 'stated' }), input);
    expect(anyScope.values.total_area).toBe(500);
    expect(anyScope.outputs.total_area.sourceScope).toBeNull();
    const legacyDefault = evaluateAreaRules(rules({ mode: 'source', source: 'built_up' }), input);
    expect(legacyDefault.values.total_area).toBeNull();
    expect(legacyDefault.outputs.total_area.sourceScope).toBe('unit');
  });

  it('keeps source output keys disjoint from canonical output keys', () => {
    const snapshot = collectAreaSources(legacy());
    expect(Object.keys(snapshot.values)).not.toEqual(expect.arrayContaining(['total_area', 'private_area', 'shared_area']));
  });

  it('records default unit scope and raw provenance used by formulas', () => {
    const rules: ProjectAreaRules = {
      ...createDefaultAreaRules(),
      outputs: {
        total_area: { mode: 'formula', formula: 'private_area + shared_area' },
        private_area: { mode: 'source', source: 'registered_private_area' },
        shared_area: { mode: 'source', source: 'registered_common_area', method: 'manual', scope: 'unit' },
      },
    };
    const result = evaluateAreaRules(rules, {
      ...legacy(null),
      readings: [
        reading({ id: 'private', kind: 'registered_private_area', value: 120 }),
        reading({ id: 'shared', kind: 'registered_common_area', method: 'manual', value: 30 }),
      ],
    });
    expect(result.values.total_area).toBe(150);
    expect(result.outputs.private_area).toMatchObject({ sourceMethod: null, sourceScope: 'unit', readingIds: ['private'] });
    expect(result.outputs.shared_area).toMatchObject({ sourceMethod: 'manual', sourceScope: 'unit', readingIds: ['shared'] });
    expect(result.outputs.total_area).toMatchObject({ source: null, sourceMethod: null, sourceScope: null, readingIds: [] });
    const key = areaSourceSelectionKey('registered_private_area', { scope: 'unit' });
    expect(selectedAreaSource(collectAreaSources({
      ...legacy(null),
      readings: [reading({ id: 'private', kind: 'registered_private_area', value: 120 })],
    }, { selectors: [{ scope: 'unit' }] }), 'registered_private_area', { scope: 'unit' })).toEqual({ value: 120, readingIds: ['private'] });
    expect(key).toContain('scope=unit');
  });
});

describe('manual area corrections after a re-read', () => {
  const rules: ProjectAreaRules = {
    ...createDefaultAreaRules(),
    outputs: {
      total_area: { mode: 'source', source: 'built_up' },
      private_area: { mode: 'source', source: 'registered_private_area' },
      shared_area: { mode: 'manual', value: null },
    },
  };

  it('keeps an orphan correction archived and leaves its new raw reading unresolved', () => {
    const correction = reading({ id: 'manual-old', origin: 'manual', method: 'manual', overridesId: 'removed-raw', value: 201 });
    const reread = [
      reading({ id: 'new-raw', value: 205 }),
      reading({ id: 'private', kind: 'registered_private_area', value: 150 }),
    ];
    const merged = mergeManualOverrides(reread.filter((row) => row.origin !== 'manual'), [correction], 'unit-a');
    expect(merged.unmatchedManualRows).toEqual([correction]);
    const result = evaluateAreaRules(rules, { ...legacy(null), readings: [...reread, correction] });
    expect(result.values.total_area).toBeNull();
    expect(result.values.private_area).toBe(150);
    expect(result.outputs.total_area.readingIds).toEqual(expect.arrayContaining(['manual-old', 'new-raw']));
    expect(result.problems.some((problem) => problem.code === 'missing_input'
      && problem.message === 'A manual area correction is missing its raw target.')).toBe(true);
  });

  it('flags an orphan correction with several same-kind targets as ambiguous', () => {
    const correction = reading({ id: 'manual-old', origin: 'manual', method: 'manual', overridesId: 'removed-raw', value: 201 });
    const reread = [reading({ id: 'new-a', value: 205 }), reading({ id: 'new-b', value: 205 })];
    const result = evaluateAreaRules(rules, { ...legacy(null), readings: [...reread, correction] });
    expect(result.values.total_area).toBeNull();
    expect(result.outputs.total_area.readingIds).toEqual(expect.arrayContaining(['manual-old', 'new-a', 'new-b']));
    expect(result.problems.some((problem) => problem.code === 'ambiguous_source'
      && problem.message === 'A manual area correction has more than one possible raw target.')).toBe(true);
  });

  it('applies a valid correction without blocking unrelated source kinds', () => {
    const raw = reading({ id: 'raw', value: 200 });
    const correction = reading({ id: 'manual', origin: 'manual', method: 'manual', overridesId: 'raw', value: 201 });
    const result = evaluateAreaRules(rules, {
      ...legacy(null),
      readings: [raw, correction, reading({ id: 'private', kind: 'registered_private_area', value: 150 })],
    });
    expect(result.values.total_area).toBe(201);
    expect(result.values.private_area).toBe(150);
    expect(result.outputs.total_area.readingIds).toEqual(['manual']);
    expect(result.problems.some((problem) => problem.message.includes('manual area correction'))).toBe(false);
  });
});

describe('room eligibility, exclusions and manual overrides', () => {
  it('leaves sums unresolved when eligibility or trust is unknown', () => {
    const missingEligibility = collectAreaSources({ ...legacy(), rooms: [room({ indoorSumEligible: undefined })] });
    expect(missingEligibility.values.room_stated_area).toBeNull();
    expect(missingEligibility.values.room_measured_area).toBeNull();
    const untrusted = collectAreaSources({ ...legacy(), rooms: [room({ trusted: null })] });
    expect(untrusted.values.room_stated_area).toBeNull();
    const explicitlyIneligible = collectAreaSources({ ...legacy(), rooms: [room({ indoorSumEligible: false })] });
    expect(explicitlyIneligible.values.room_stated_area).toBeNull();
  });

  it('excludes outdoor, common, void, excluded, untrusted and continuing rows', () => {
    const exclusions = [
      { outdoor: true }, { common: true }, { void: true }, { excluded: true },
      { trusted: false }, { continuingUnit: true },
    ];
    const snapshot = collectAreaSources({
      ...legacy(),
      rooms: [room(), ...exclusions.map((flags, index) => room({ id: `excluded-${index}`, ...flags }))],
    });
    expect(snapshot.values.room_stated_area).toBe(20);
    expect(snapshot.readingIds.room_stated_area).toEqual(['room-1']);
  });

  it('never partially sums an eligible room with a missing or invalid value', () => {
    const missing = collectAreaSources({ ...legacy(), rooms: [room(), room({ id: 'missing', statedAreaM2: null })] });
    expect(missing.values.room_stated_area).toBeNull();
    const invalid = evaluateAreaRules({
      ...createDefaultAreaRules(),
      outputs: { ...createDefaultAreaRules().outputs, total_area: { mode: 'source', source: 'room_stated_area' } },
    }, { ...legacy(null), rooms: [room(), room({ id: 'bad', statedAreaM2: -1 })] });
    expect(invalid.values.total_area).toBeNull();
    expect(invalid.problems.some((problem) => problem.code === 'invalid_number')).toBe(true);
  });

  it('keeps metric extents independent of page-coordinate points', () => {
    const original = room({ measuredExtentXM: 4.2, measuredExtentYM: 5.1, measuredExtentSourceBox: { x0: 0, y0: 0, x1: 42, y1: 51 } });
    const snapshot = collectAreaSources({ ...legacy(), rooms: [original] });
    expect(snapshot.values.room_stated_area).toBe(20);
    expect(original.measuredPageExtents).toEqual({ x0: 20, y0: 20, x1: 200, y1: 220 });
    expect(original.measuredExtentXM).toBe(4.2);
    expect(original.measuredExtentYM).toBe(5.1);
  });

  it('keeps an orphan linked override unresolved instead of adding a physical room', () => {
    const override = room({ id: 'manual-1', origin: 'manual', overridesId: 'old-room', roomKey: 'corrected-key', statedAreaM2: 21 });
    const reread = [room({ id: 'new-room', roomKey: 'new-key', statedAreaM2: 20 })];
    const merged = mergeManualOverrides(reread, [override], 'unit-a');
    expect(merged.rows.filter((row) => row.id === 'manual-1')).toHaveLength(0);
    expect(merged.unmatchedManualRows).toEqual([override]);
    expect(collectAreaSources({ ...legacy(), rooms: [...reread, override] }).values.room_stated_area).toBeNull();
    expect(reread[0]?.statedAreaM2).toBe(20);
  });

  it('retains ambiguous overrides as unresolved evidence without double counting', () => {
    const reread = [room({ id: 'new-a', roomKey: 'same' }), room({ id: 'new-b', roomKey: 'same' })];
    const override = room({ id: 'manual-1', origin: 'manual', overridesId: 'missing-old', roomKey: 'same' });
    const merged = mergeManualOverrides(reread, [override], 'unit-a');
    expect(merged.rows).toHaveLength(2);
    expect(merged.unmatchedManualRows).toEqual([override]);
    expect(collectAreaSources({ ...legacy(), rooms: [...reread, override] }).values.room_stated_area).toBeNull();
  });

  it('counts a genuinely added eligible trusted manual room and isolates other units', () => {
    const raw = room({ id: 'raw-room' });
    const rawBefore = structuredClone(raw);
    const added = room({ id: 'added', unitId: 'unit-a', origin: 'manual', overridesId: null, roomKey: null, statedAreaM2: 12 });
    const other = room({ id: 'other', unitId: 'unit-b', origin: 'manual', overridesId: null, roomKey: null, statedAreaM2: 100 });
    const merged = mergeManualOverrides([raw], [added, other], 'unit-a');
    expect(merged.unmatchedManualRows).toEqual([added]);
    expect(collectAreaSources({ ...legacy(), rooms: [raw, added, other] }).values.room_stated_area).toBe(32);
    expect(raw).toEqual(rawBefore);
    expect(raw.origin).toBeUndefined();
  });

  it('applies a linked correction to its raw target while retaining new reread rows', () => {
    const raw = room({ id: 'raw-room' });
    const corrected = room({ id: 'manual-1', origin: 'manual', overridesId: 'raw-room', statedAreaM2: 21 });
    const reread = [raw, room({ id: 'new-room', statedAreaM2: 12 })];
    const merged = mergeManualOverrides(reread, [corrected], 'unit-a');
    expect(merged.overriddenRawRows).toEqual([raw]);
    expect(merged.rows.map((row) => row.id)).toEqual(['manual-1', 'new-room']);
    expect(collectAreaSources({ ...legacy(), rooms: [...reread, corrected] }).values.room_stated_area).toBe(33);
    expect(raw.statedAreaM2).toBe(20);
  });
});

describe('selected price basis', () => {
  const values = { total_area: 220, private_area: 180, shared_area: 40 };

  it('can retain legacy unit_area or select any canonical output', () => {
    expect(selectPriceBasis('unit_area', values, 200)).toEqual({
      basis: 'unit_area', origin: 'legacy', output: null, areaM2: 200,
    });
    expect(selectPriceBasis('private_area', values, 200)).toEqual({
      basis: 'private_area', origin: 'canonical', output: 'private_area', areaM2: 180,
    });
    expect(pricePerSquareMeter(900000, selectPriceBasis('private_area', values, 200))).toBe(5000);
    expect(pricePerSquareMeter(900000, selectPriceBasis('total_area', values, 200))).toBe(900000 / 220);
  });

  it('keeps unresolved and zero-area prices unresolved', () => {
    const unresolved = selectPriceBasis('shared_area', { ...values, shared_area: null }, 200);
    expect(pricePerSquareMeter(100, unresolved)).toBeNull();
    expect(pricePerSquareMeter(100, selectPriceBasis('shared_area', { ...values, shared_area: 0 }, 200))).toBeNull();
  });
});
