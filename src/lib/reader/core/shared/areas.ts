/**
 * Canonical area rules and their pure calculation engine.
 *
 * Readings and room measurements are immutable facts collected per unit. Rules
 * only choose or combine those facts; they never rewrite them. In particular,
 * legacy `unit_area` is a raw reading, while the three canonical outputs are
 * calculated values and can never be selected as raw sources.
 */

export const CANONICAL_AREA_OUTPUTS = ['total_area', 'private_area', 'shared_area'] as const;
export type CanonicalAreaOutput = (typeof CANONICAL_AREA_OUTPUTS)[number];

export const AREA_READING_KINDS = [
  'built_up',
  'gross_floor',
  'area',
  // Ordinary developer figures: these do not imply a registered/legal area.
  'total',
  'private',
  'shared',
  'interior',
  'plot',
  'outdoor',
  'registered_unit_area',
  'registered_private_area',
  'registered_common_area',
] as const;
export type AreaReadingKind = (typeof AREA_READING_KINDS)[number];

/** Semantic, stable across units and uploads. Never a database row id. */
export const AREA_SOURCE_KINDS = [
  'unit_area',
  ...AREA_READING_KINDS,
  'room_stated_area',
  'room_measured_area',
] as const;
export type AreaSourceKind = (typeof AREA_SOURCE_KINDS)[number];
export type AreaFormulaVariable = CanonicalAreaOutput | AreaSourceKind;

export type AreaReadingScope = 'unit' | 'plot' | 'building' | 'floor' | 'room' | 'other';
export type AreaReadingMethod = 'stated' | 'measured' | 'manual';

export interface AreaBox {
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
}

/** A reader/UI explanation, not the original text (which remains in `printed`). */
export interface AreaEvidence {
  readonly key: string;
  readonly values?: Readonly<Record<string, string | number | boolean | null>>;
}

/**
 * One immutable area fact. `id` identifies the fact, never its formula name.
 * `unitId` is the unit's stable natural_key, retained from proposal to inventory.
 * Reader rows and separate manual-override rows each keep their own identity.
 */
export interface AreaReading {
  readonly id: string;
  readonly unitId: string;
  readonly origin?: 'raw' | 'manual';
  /** For a manual override, the immutable raw row it refines. */
  readonly overridesId?: string | null;
  readonly kind: AreaReadingKind;
  readonly scope: AreaReadingScope;
  readonly method: AreaReadingMethod;
  /** Square metres. Null means not read; strings are never coerced. */
  readonly value: number | null;
  readonly printed: string | null;
  readonly fileId: string | null;
  readonly page: number | null;
  readonly box: AreaBox | null;
  readonly evidence: readonly AreaEvidence[];
}

/**
 * One row of a unit's repeating room table. `variable` is a stable semantic
 * row key (for example `kitchen` or `bedroom_1`), not a formula by itself.
 * Printed dimensions/area and approximate grid measurements stay independent.
 * `unitId` is the stable natural_key through proposal and confirmed inventory.
 * Raw rows and manual overrides retain separate identities, even for one room.
 */
export interface RoomMeasurement {
  readonly id: string;
  readonly unitId: string;
  /** Set for an independent manual override; raw reader facts remain separate. */
  readonly origin?: 'raw' | 'manual';
  /** Stable raw row this manual row overrides; never overwrite the raw evidence. */
  readonly overridesId?: string | null;
  readonly variable: string | null;
  readonly floor: string | null;
  readonly roomKey: string | null;
  readonly label: string | null;
  readonly statedWidthM: number | null;
  readonly statedDepthM: number | null;
  /** Original printed dimensions, including irregular rooms with no width/depth. */
  readonly statedDimensionsText?: string | null;
  readonly statedAreaM2: number | null;
  readonly measuredAreaM2: number | null;
  readonly measuredApproximate: boolean;
  readonly outdoor?: boolean;
  readonly common?: boolean;
  readonly void?: boolean;
  readonly excluded?: boolean;
  /** A missing trust value is unknown, not a certification. */
  readonly trusted?: boolean | null;
  /** This is only one storey of a unit continuing on another sheet. */
  readonly continuingUnit?: boolean;
  /**
   * Explicit designation for indoor sums. Only true is eligible; old rows with
   * no designation leave the sum unresolved rather than certify a private area.
   */
  readonly indoorSumEligible?: boolean;
  readonly fileId: string | null;
  readonly page: number | null;
  /** Source page-coordinate bounding box in points, never dimensions in metres. */
  readonly measuredPageExtents: AreaBox | null;
  /** Optional actual measured extents in metres; independent of the page box. */
  readonly measuredExtentXM?: number | null;
  readonly measuredExtentYM?: number | null;
  /** Optional metre conversion/source for those extents, without replacing raw evidence. */
  readonly measuredExtentSourceBox?: AreaBox | null;
  readonly evidence: readonly AreaEvidence[];
}

/** Optional raw-reading filters. Omitted selectors retain legacy unfiltered lookup. */
export interface AreaSourceSelector {
  readonly method?: AreaReadingMethod;
  readonly scope?: AreaReadingScope;
}

export type AreaOutputRule =
  | ({ readonly mode: 'source'; readonly source: AreaSourceKind } & AreaSourceSelector)
  | { readonly mode: 'manual'; readonly value: number | null }
  | { readonly mode: 'formula'; readonly formula: string };

export type AreaOutputRules = Readonly<Record<CanonicalAreaOutput, AreaOutputRule>>;
export type AreaPriceBasis = 'unit_area' | CanonicalAreaOutput;

/** Version belongs to the saved project configuration, not to source readings. */
export interface ProjectAreaRules {
  readonly version: number;
  readonly outputs: AreaOutputRules;
  readonly priceBasis: AreaPriceBasis;
}

export const AREA_RULES_VERSION = 1;

/** Existing inventory keeps its area. No private/shared meaning is invented. */
export const DEFAULT_AREA_RULES: ProjectAreaRules = {
  version: AREA_RULES_VERSION,
  outputs: {
    total_area: { mode: 'source', source: 'unit_area' },
    private_area: { mode: 'manual', value: null },
    shared_area: { mode: 'manual', value: null },
  },
  priceBasis: 'total_area',
};

export function createDefaultAreaRules(): ProjectAreaRules {
  return { ...DEFAULT_AREA_RULES, outputs: { ...DEFAULT_AREA_RULES.outputs } };
}

export interface AreaCalculationInput {
  readonly unitId: string;
  /** The existing UnitData.unit_area value, already converted to square metres. */
  readonly unitArea: number | null;
  /** Collections may contain other units; only this unit's rows are mapped. */
  readonly readings?: readonly AreaReading[];
  readonly rooms?: readonly RoomMeasurement[];
}

export type AreaProblemCode =
  | 'invalid_number'
  | 'invalid_formula'
  | 'unknown_identifier'
  | 'unknown_source'
  | 'ambiguous_source'
  | 'missing_input'
  | 'circular_formula'
  | 'division_by_zero'
  | 'non_finite_result'
  | 'negative_result';

/** `output` and `reference` locate the problem; UI translations use `code`. */
export interface AreaProblem {
  readonly code: AreaProblemCode;
  readonly message: string;
  readonly output: CanonicalAreaOutput | null;
  readonly reference: string | null;
}

const areaProblem = (
  code: AreaProblemCode,
  message: string,
  output: CanonicalAreaOutput | null = null,
  reference: string | null = null,
): AreaProblem => ({ code, message, output, reference });

/** Strict square-metre validation: no coercion, NaN, infinity, or negatives. */
export function validateSquareMeters(value: unknown, reference: string | null = null): AreaProblem | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    return areaProblem('invalid_number', 'Area must be a finite, nonnegative number of square metres.', null, reference);
  }
  return null;
}

export function isCanonicalAreaOutput(value: string): value is CanonicalAreaOutput {
  return (CANONICAL_AREA_OUTPUTS as readonly string[]).includes(value);
}

export function isAreaSourceKind(value: string): value is AreaSourceKind {
  return (AREA_SOURCE_KINDS as readonly string[]).includes(value);
}

export function isAreaFormulaVariable(value: string): value is AreaFormulaVariable {
  return isCanonicalAreaOutput(value) || isAreaSourceKind(value);
}

export type AreaFormulaExpression =
  | { readonly type: 'number'; readonly value: number }
  | { readonly type: 'reference'; readonly name: string }
  | { readonly type: 'unary'; readonly operator: '+' | '-'; readonly operand: AreaFormulaExpression }
  | {
      readonly type: 'binary';
      readonly operator: '+' | '-' | '*' | '/';
      readonly left: AreaFormulaExpression;
      readonly right: AreaFormulaExpression;
    };

export type AreaFormulaParseResult =
  | { readonly ok: true; readonly expression: AreaFormulaExpression; readonly dependencies: readonly string[] }
  | { readonly ok: false; readonly problem: AreaProblem };

type FormulaToken =
  | { readonly type: 'number'; readonly value: number }
  | { readonly type: 'name'; readonly value: string }
  | { readonly type: 'operator'; readonly value: '+' | '-' | '*' | '/' }
  | { readonly type: 'left_parenthesis' }
  | { readonly type: 'right_parenthesis' }
  | { readonly type: 'end' };

function formulaTokens(formula: string): FormulaToken[] | null {
  if (!formula.trim() || formula.length > 1000) return null;
  const tokens: FormulaToken[] = [];
  let at = 0;
  while (at < formula.length) {
    const rest = formula.slice(at);
    const space = /^\s+/.exec(rest);
    if (space) {
      at += space[0].length;
      continue;
    }
    const number = /^(?:\d+(?:\.\d*)?|\.\d+)/.exec(rest);
    if (number) {
      const value = Number(number[0]);
      if (!Number.isFinite(value)) return null;
      tokens.push({ type: 'number', value });
      at += number[0].length;
      continue;
    }
    const name = /^[A-Za-z_][A-Za-z0-9_]*/.exec(rest);
    if (name) {
      tokens.push({ type: 'name', value: name[0] });
      at += name[0].length;
      continue;
    }
    const character = formula[at];
    if (character === '+' || character === '-' || character === '*' || character === '/') {
      tokens.push({ type: 'operator', value: character });
    } else if (character === '(') {
      tokens.push({ type: 'left_parenthesis' });
    } else if (character === ')') {
      tokens.push({ type: 'right_parenthesis' });
    } else {
      return null;
    }
    at += 1;
    if (tokens.length > 256) return null;
  }
  tokens.push({ type: 'end' });
  return tokens;
}

class AreaFormulaParser {
  private at = 0;
  private depth = 0;

  constructor(private readonly tokens: readonly FormulaToken[]) {}

  parse(): AreaFormulaExpression | null {
    const expression = this.additive();
    return expression && this.current().type === 'end' ? expression : null;
  }

  private current(): FormulaToken {
    return this.tokens[this.at] ?? { type: 'end' };
  }

  private takeOperator(operator: string): boolean {
    const token = this.current();
    if (token.type !== 'operator' || token.value !== operator) return false;
    this.at += 1;
    return true;
  }

  private additive(): AreaFormulaExpression | null {
    let left = this.multiplicative();
    if (!left) return null;
    for (;;) {
      const token = this.current();
      if (token.type !== 'operator' || (token.value !== '+' && token.value !== '-')) break;
      this.at += 1;
      const right = this.multiplicative();
      if (!right) return null;
      left = { type: 'binary', operator: token.value, left, right };
    }
    return left;
  }

  private multiplicative(): AreaFormulaExpression | null {
    let left = this.unary();
    if (!left) return null;
    for (;;) {
      const token = this.current();
      if (token.type !== 'operator' || (token.value !== '*' && token.value !== '/')) break;
      this.at += 1;
      const right = this.unary();
      if (!right) return null;
      left = { type: 'binary', operator: token.value, left, right };
    }
    return left;
  }

  private unary(): AreaFormulaExpression | null {
    if (this.takeOperator('+')) {
      const operand = this.unary();
      return operand ? { type: 'unary', operator: '+', operand } : null;
    }
    if (this.takeOperator('-')) {
      const operand = this.unary();
      return operand ? { type: 'unary', operator: '-', operand } : null;
    }
    return this.primary();
  }

  private primary(): AreaFormulaExpression | null {
    const token = this.current();
    if (token.type === 'number') {
      this.at += 1;
      return { type: 'number', value: token.value };
    }
    if (token.type === 'name') {
      this.at += 1;
      return { type: 'reference', name: token.value };
    }
    if (token.type !== 'left_parenthesis' || this.depth >= 64) return null;
    this.at += 1;
    this.depth += 1;
    const expression = this.additive();
    this.depth -= 1;
    if (!expression || this.current().type !== 'right_parenthesis') return null;
    this.at += 1;
    return expression;
  }
}

export function areaFormulaDependencies(expression: AreaFormulaExpression): string[] {
  const names = new Set<string>();
  const visit = (node: AreaFormulaExpression): void => {
    if (node.type === 'reference') names.add(node.name);
    else if (node.type === 'unary') visit(node.operand);
    else if (node.type === 'binary') {
      visit(node.left);
      visit(node.right);
    }
  };
  visit(expression);
  return [...names];
}

/** Parses only names, decimal numbers, + - * /, unary signs and parentheses. */
export function parseAreaFormula(formula: string): AreaFormulaParseResult {
  const tokens = formulaTokens(formula);
  const expression = tokens ? new AreaFormulaParser(tokens).parse() : null;
  if (!expression) {
    return { ok: false, problem: areaProblem('invalid_formula', 'Formula must contain only area names, numbers, +, -, *, / and parentheses.') };
  }
  return { ok: true, expression, dependencies: areaFormulaDependencies(expression) };
}

export interface AreaFormulaEvaluation {
  readonly value: number | null;
  readonly problems: readonly AreaProblem[];
}

type Calculation = { readonly value: number | null; readonly problem: AreaProblem | null };
const calculated = (value: number): Calculation => ({ value, problem: null });
const failedCalculation = (problem: AreaProblem): Calculation => ({ value: null, problem });

function checkedResult(value: number, output: CanonicalAreaOutput | null): Calculation {
  if (!Number.isFinite(value)) return failedCalculation(areaProblem('non_finite_result', 'Formula produced a non-finite number.', output));
  if (value < 0) return failedCalculation(areaProblem('negative_result', 'Formula produced a negative area.', output));
  return calculated(value);
}

/** Evaluates a parsed formula without eval. Null dependencies stay unresolved. */
export function evaluateAreaFormula(
  expression: AreaFormulaExpression,
  variables: Readonly<Partial<Record<AreaFormulaVariable, number | null>>>,
  output: CanonicalAreaOutput | null = null,
): AreaFormulaEvaluation {
  const visit = (node: AreaFormulaExpression): Calculation => {
    if (node.type === 'number') return checkedResult(node.value, output);
    if (node.type === 'reference') {
      if (!isAreaFormulaVariable(node.name)) {
        return failedCalculation(areaProblem('unknown_identifier', `Unknown area name: ${node.name}.`, output, node.name));
      }
      const value = variables[node.name];
      if (value === undefined || value === null) {
        return failedCalculation(areaProblem('missing_input', `Area input is unresolved: ${node.name}.`, output, node.name));
      }
      const invalid = validateSquareMeters(value, node.name);
      return invalid ? failedCalculation({ ...invalid, output }) : calculated(value);
    }
    if (node.type === 'unary') {
      const operand = visit(node.operand);
      if (operand.problem || operand.value === null) return operand;
      return checkedResult(node.operator === '-' ? -operand.value : operand.value, output);
    }
    const left = visit(node.left);
    if (left.problem || left.value === null) return left;
    const right = visit(node.right);
    if (right.problem || right.value === null) return right;
    if (node.operator === '/' && right.value === 0) {
      return failedCalculation(areaProblem('division_by_zero', 'Formula divides by zero.', output));
    }
    const value = node.operator === '+' ? left.value + right.value
      : node.operator === '-' ? left.value - right.value
        : node.operator === '*' ? left.value * right.value
          : left.value / right.value;
    return checkedResult(value, output);
  };
  const result = visit(expression);
  return { value: result.value, problems: result.problem ? [result.problem] : [] };
}

export interface AreaSourceSnapshot {
  readonly values: Readonly<Record<AreaSourceKind, number | null>>;
  /** Every reading supporting the selected semantic source, including duplicates. */
  readonly readingIds: Readonly<Record<AreaSourceKind, readonly string[]>>;
  /** Method/scope-filtered readings, keyed by `areaSourceSelectionKey`. */
  readonly selectedValues: Readonly<Record<string, number | null>>;
  readonly selectedReadingIds: Readonly<Record<string, readonly string[]>>;
  /** Problems for each exact selection, including selections unused by a rule. */
  readonly selectedProblems: Readonly<Record<string, readonly AreaProblem[]>>;
  readonly problems: readonly AreaProblem[];
}

export interface AreaSourceCollectionOptions {
  readonly selector?: AreaSourceSelector;
  /** Additional exact selections needed by several differently filtered rules. */
  readonly selectors?: readonly AreaSourceSelector[];
  /** Evaluation sets this false; unrelated raw conflicts are not output failures. */
  readonly reportIrrelevantProblems?: boolean;
}

const emptySourceRecord = <T>(value: T): Record<AreaSourceKind, T> => ({
  unit_area: value,
  built_up: value,
  gross_floor: value,
  area: value,
  total: value,
  private: value,
  shared: value,
  interior: value,
  plot: value,
  outdoor: value,
  registered_unit_area: value,
  registered_private_area: value,
  registered_common_area: value,
  room_stated_area: value,
  room_measured_area: value,
});

/** A stable internal/display key; raw kind alone remains the legacy unfiltered form. */
export function areaSourceSelectionKey(source: AreaSourceKind, selector: AreaSourceSelector = {}): string {
  return `${source}|method=${selector.method ?? '*'}|scope=${selector.scope ?? '*'}`;
}

/** Sum only explicitly eligible indoor rows; a missing included value is unresolved. */
function roomSum(rooms: readonly RoomMeasurement[], field: 'statedAreaM2' | 'measuredAreaM2', reference: AreaSourceKind): Calculation & { problems: AreaProblem[] } {
  const included = rooms.filter((room) => room.indoorSumEligible === true
    && room.outdoor !== true && room.common !== true && room.void !== true
    && room.excluded !== true && room.trusted === true && room.continuingUnit !== true);
  if (!included.length) return { value: null, problem: null, problems: [] };
  let sum = 0;
  const problems: AreaProblem[] = [];
  for (const room of included) {
    const value: unknown = room[field];
    if (value === null || value === undefined) return { value: null, problem: null, problems };
    const invalid = validateSquareMeters(value, reference);
    if (invalid) {
      problems.push(invalid);
      return { value: null, problem: invalid, problems };
    }
    if (typeof value !== 'number') {
      const problem = areaProblem('invalid_number', 'Area must be a finite, nonnegative number of square metres.', null, reference);
      problems.push(problem);
      return { value: null, problem, problems };
    }
    sum += value;
  }
  const result = checkedResult(sum, null);
  return { ...result, problems: result.problem ? [result.problem] : [] };
}

export interface MergedMeasurementRows<T> {
  /** Effective calculation/display rows, with each manual override appearing once. */
  readonly rows: readonly T[];
  /** Replaced immutable raw evidence; callers retain these alongside effective rows. */
  readonly overriddenRawRows: readonly T[];
  /** Manual rows without a unique raw target are retained, never silently discarded. */
  readonly unmatchedManualRows: readonly T[];
}

/**
 * Applies manual rows to immutable raw rows without mutating either collection.
 * Explicit `overridesId`, then identical id, then a unique non-null roomKey match
 * selects a target. Other units and new re-read rows are untouched.
 */
export function mergeManualOverrides<T extends {
  readonly id: string;
  readonly unitId: string;
  readonly overridesId?: string | null;
  readonly roomKey?: string | null;
}>(rawRows: readonly T[], manualRows: readonly T[], unitId: string): MergedMeasurementRows<T> {
  const ownRaw = rawRows.filter((row) => row.unitId === unitId);
  const rows = [...ownRaw];
  const overridden = new Set<T>();
  const unmatched: T[] = [];
  for (const manual of manualRows) {
    if (manual.unitId !== unitId) continue;
    const matches = (target: T, at: number): boolean => rows[at] === target;
    let at = manual.overridesId ? rows.findIndex((row) => row.id === manual.overridesId) : -1;
    if (at < 0) at = rows.findIndex((row) => row.id === manual.id);
    if (at < 0 && manual.roomKey) {
      const candidates = rows.map((row, index) => row.roomKey === manual.roomKey ? index : -1).filter((index) => index >= 0);
      if (candidates.length === 1) at = candidates[0]!;
    }
    if (at < 0) {
      unmatched.push(manual);
      // A linked orphan is unresolved evidence, not a newly added physical row.
      // Only an independent manual addition joins the effective collection.
      if (!manual.overridesId) rows.push(manual);
    } else {
      const target = rows[at]!;
      if (matches(target, at)) overridden.add(target);
      rows[at] = manual;
    }
  }
  return { rows, overriddenRawRows: [...overridden], unmatchedManualRows: unmatched };
}

interface ReadingSelection {
  readonly value: number | null;
  readonly ids: readonly string[];
  readonly problems: readonly AreaProblem[];
}

function selectReadings(
  readings: readonly AreaReading[],
  unmatchedManualRows: readonly AreaReading[],
  kind: AreaReadingKind,
  selector: AreaSourceSelector = {},
  reference: string,
): ReadingSelection {
  const candidates = readings.filter((reading) => reading.kind === kind && reading.value !== null
    && (selector.method === undefined || reading.method === selector.method)
    && (selector.scope === undefined || reading.scope === selector.scope));
  const orphans = unmatchedManualRows.filter((reading) => reading.overridesId && reading.kind === kind
    && (selector.method === undefined || reading.method === selector.method)
    && (selector.scope === undefined || reading.scope === selector.scope));
  let selected: number | null = null;
  let conflicting = false;
  const ids: string[] = [];
  const problems: AreaProblem[] = [];
  for (const orphan of orphans) {
    const possibleTargets = candidates.filter((reading) => reading.kind === orphan.kind);
    problems.push(possibleTargets.length > 1
      ? areaProblem('ambiguous_source', 'A manual area correction has more than one possible raw target.', null, reference)
      : areaProblem('missing_input', 'A manual area correction is missing its raw target.', null, reference));
    ids.push(orphan.id);
  }
  for (const reading of candidates) {
    const invalid = validateSquareMeters(reading.value, reference);
    if (invalid) {
      problems.push(invalid);
      conflicting = true;
      continue;
    }
    ids.push(reading.id);
    if (selected !== null && selected !== reading.value) conflicting = true;
    else selected = reading.value;
  }
  if (conflicting || orphans.length) {
    if (conflicting) problems.push(areaProblem('ambiguous_source', `Conflicting or invalid ${reference} readings require a person to choose.`, null, reference));
    return { value: null, ids, problems };
  }
  return { value: selected, ids, problems };
}

/** Resolve a filtered source rule from the snapshot without considering other filters. */
export function selectedAreaSource(snapshot: AreaSourceSnapshot, source: AreaSourceKind, selector: AreaSourceSelector = {}): { readonly value: number | null; readonly readingIds: readonly string[] } {
  const key = areaSourceSelectionKey(source, selector);
  return {
    value: snapshot.selectedValues[key] ?? (!selector.method && !selector.scope ? snapshot.values[source] : null),
    readingIds: snapshot.selectedReadingIds[key] ?? (!selector.method && !selector.scope ? snapshot.readingIds[source] : []),
  };
}

/** Maps facts by kind/method/scope and owning natural_key; conflicts never pick by order. */
export function collectAreaSources(input: AreaCalculationInput, options: AreaSourceCollectionOptions = {}): AreaSourceSnapshot {
  const values = emptySourceRecord<number | null>(null);
  const readingIds = emptySourceRecord<readonly string[]>([]);
  const selectedValues: Record<string, number | null> = {};
  const selectedReadingIds: Record<string, readonly string[]> = {};
  const selectedProblems: Record<string, readonly AreaProblem[]> = {};
  const problems: AreaProblem[] = [];
  if (input.unitArea !== null) {
    const invalid = validateSquareMeters(input.unitArea, 'unit_area');
    if (invalid) {
      problems.push(invalid);
      selectedProblems[areaSourceSelectionKey('unit_area')] = [invalid];
      selectedProblems[areaSourceSelectionKey('unit_area', { scope: 'unit' })] = [invalid];
    } else values.unit_area = input.unitArea;
  }
  // The legacy scalar has no reading row, but its normalized unit-scoped lookup
  // still needs the same value as the legacy unfiltered record.
  const unitAreaSelector = { scope: 'unit' } as const;
  selectedValues[areaSourceSelectionKey('unit_area', unitAreaSelector)] = values.unit_area;
  selectedReadingIds[areaSourceSelectionKey('unit_area', unitAreaSelector)] = [];

  const suppliedReadings = input.readings ?? [];
  const mergedReadings = suppliedReadings.some((reading) => reading.origin === 'manual')
    ? mergeManualOverrides(suppliedReadings.filter((reading) => reading.origin !== 'manual'), suppliedReadings.filter((reading) => reading.origin === 'manual'), input.unitId)
    : null;
  const ownReadings = (mergedReadings?.rows ?? suppliedReadings).filter((reading) => reading.unitId === input.unitId);
  const unmatchedAreaReadings = mergedReadings?.unmatchedManualRows ?? [];
  const selectors: AreaSourceSelector[] = [
    { scope: 'unit' },
    ...(options.selector ? [options.selector] : []),
    ...(options.selectors ?? []),
  ];
  for (const kind of AREA_READING_KINDS) {
    for (const selector of selectors) {
      const key = areaSourceSelectionKey(kind, selector);
      if (selectedReadingIds[key]) continue;
      const selected = selectReadings(ownReadings, unmatchedAreaReadings, kind, selector, key);
      selectedValues[key] = selected.value;
      selectedReadingIds[key] = selected.ids;
      selectedProblems[key] = selected.problems;
      const legacyDefault = selector.scope === 'unit' && selector.method === undefined;
      if (legacyDefault) {
        readingIds[kind] = selected.ids;
        values[kind] = selected.value;
      }
      if (options.reportIrrelevantProblems !== false || options.selector) problems.push(...selected.problems);
    }
  }

  const suppliedRooms = (input.rooms ?? []).filter((room) => room.unitId === input.unitId);
  const mergedRooms = suppliedRooms.some((room) => room.origin === 'manual')
    ? mergeManualOverrides(suppliedRooms.filter((room) => room.origin !== 'manual'), suppliedRooms.filter((room) => room.origin === 'manual'), input.unitId)
    : null;
  const ownRooms = mergedRooms?.rows ?? suppliedRooms;
  const stated = roomSum(ownRooms, 'statedAreaM2', 'room_stated_area');
  const measured = roomSum(ownRooms, 'measuredAreaM2', 'room_measured_area');
  const unresolvedOverrides = (mergedRooms?.unmatchedManualRows ?? []).filter((room) => room.overridesId
    && room.indoorSumEligible === true && room.outdoor !== true && room.common !== true && room.void !== true
    && room.excluded !== true && room.trusted === true && room.continuingUnit !== true);
  const overrideProblems = (reference: AreaSourceKind): AreaProblem[] => unresolvedOverrides.map((room) => {
    const ambiguous = room.roomKey !== null
      && ownRooms.filter((candidate) => candidate.roomKey === room.roomKey).length > 1;
    return ambiguous
      ? areaProblem('ambiguous_source', 'A manual room correction has more than one possible raw target.', null, reference)
      : areaProblem('missing_input', 'A manual room correction is missing its raw target.', null, reference);
  });
  const statedProblems = [...overrideProblems('room_stated_area'), ...stated.problems];
  const measuredProblems = [...overrideProblems('room_measured_area'), ...measured.problems];
  values.room_stated_area = statedProblems.length ? null : stated.value;
  values.room_measured_area = measuredProblems.length ? null : measured.value;
  const included = ownRooms.filter((room) => room.indoorSumEligible === true
    && room.outdoor !== true && room.common !== true && room.void !== true
    && room.excluded !== true && room.trusted === true && room.continuingUnit !== true);
  readingIds.room_stated_area = included.map((room) => room.id);
  readingIds.room_measured_area = included.map((room) => room.id);
  problems.push(...statedProblems, ...measuredProblems);
  const defaultRoomSelector = { scope: 'unit' } as const;
  selectedValues[areaSourceSelectionKey('room_stated_area', defaultRoomSelector)] = values.room_stated_area;
  selectedValues[areaSourceSelectionKey('room_measured_area', defaultRoomSelector)] = values.room_measured_area;
  selectedReadingIds[areaSourceSelectionKey('room_stated_area', defaultRoomSelector)] = readingIds.room_stated_area;
  selectedReadingIds[areaSourceSelectionKey('room_measured_area', defaultRoomSelector)] = readingIds.room_measured_area;
  selectedProblems[areaSourceSelectionKey('room_stated_area')] = statedProblems;
  selectedProblems[areaSourceSelectionKey('room_measured_area')] = measuredProblems;
  selectedProblems[areaSourceSelectionKey('room_stated_area', defaultRoomSelector)] = statedProblems;
  selectedProblems[areaSourceSelectionKey('room_measured_area', defaultRoomSelector)] = measuredProblems;
  return { values, readingIds, selectedValues, selectedReadingIds, selectedProblems, problems };
}

export interface ResolvedAreaOutput {
  readonly value: number | null;
  readonly method: AreaOutputRule['mode'];
  /** Raw source only; formulas depending on outputs do not become raw readings. */
  readonly source: AreaSourceKind | null;
  readonly sourceMethod: AreaReadingMethod | null;
  /** Null means no scope filter; legacy omitted method+scope still evaluates as unit. */
  readonly sourceScope: AreaReadingScope | null;
  readonly readingIds: readonly string[];
  readonly formula: string | null;
}

export interface SelectedPriceBasis {
  readonly basis: AreaPriceBasis;
  readonly origin: 'legacy' | 'canonical';
  readonly output: CanonicalAreaOutput | null;
  readonly areaM2: number | null;
}

export function selectPriceBasis(
  basis: AreaPriceBasis,
  values: Readonly<Record<CanonicalAreaOutput, number | null>>,
  unitArea: number | null,
): SelectedPriceBasis {
  if (basis === 'unit_area') {
    return { basis, origin: 'legacy', output: null, areaM2: validateSquareMeters(unitArea) ? null : unitArea };
  }
  return { basis, origin: 'canonical', output: basis, areaM2: values[basis] };
}

/** Price is optional in this helper; zero area never becomes a price divisor. */
export function pricePerSquareMeter(totalPrice: number | null, selected: SelectedPriceBasis): number | null {
  if (totalPrice === null || !Number.isFinite(totalPrice) || totalPrice < 0 || selected.areaM2 === null || selected.areaM2 <= 0) return null;
  const value = totalPrice / selected.areaM2;
  return Number.isFinite(value) ? value : null;
}

export interface AreaEvaluationResult {
  readonly values: Readonly<Record<CanonicalAreaOutput, number | null>>;
  readonly outputs: Readonly<Record<CanonicalAreaOutput, ResolvedAreaOutput>>;
  readonly problems: readonly AreaProblem[];
  readonly priceBasis: SelectedPriceBasis;
}

/** Resolves formulas in dependency order and detects cycles without recursion into raw sources. */
export function evaluateAreaRules(rules: ProjectAreaRules, input: AreaCalculationInput): AreaEvaluationResult {
  const selectors: AreaSourceSelector[] = [{ scope: 'unit' }];
  for (const output of CANONICAL_AREA_OUTPUTS) {
    const rule = rules.outputs[output];
    if (rule.mode === 'source') selectors.push({ method: rule.method, scope: rule.scope });
  }
  const sources = collectAreaSources(input, { selectors, reportIrrelevantProblems: false });
  const problems: AreaProblem[] = [];
  const reportSourceProblems = (source: AreaSourceKind, selector: AreaSourceSelector = {}): void => {
    problems.push(...(sources.selectedProblems[areaSourceSelectionKey(source, selector)] ?? []));
  };
  const values: Record<CanonicalAreaOutput, number | null> = { total_area: null, private_area: null, shared_area: null };
  const outputs: Record<CanonicalAreaOutput, ResolvedAreaOutput> = {
    total_area: { value: null, method: 'manual', source: null, sourceMethod: null, sourceScope: null, readingIds: [], formula: null },
    private_area: { value: null, method: 'manual', source: null, sourceMethod: null, sourceScope: null, readingIds: [], formula: null },
    shared_area: { value: null, method: 'manual', source: null, sourceMethod: null, sourceScope: null, readingIds: [], formula: null },
  };
  const state: Record<CanonicalAreaOutput, 'visiting' | 'done' | null> = { total_area: null, private_area: null, shared_area: null };

  const visit = (output: CanonicalAreaOutput): void => {
    if (state[output] === 'done') return;
    if (state[output] === 'visiting') {
      problems.push(areaProblem('circular_formula', `Circular area formula involving ${output}.`, output, output));
      return;
    }
    state[output] = 'visiting';
    const rule = rules.outputs[output];
    if (rule.mode === 'source') {
      const source: unknown = rule.source;
      if (typeof source !== 'string' || !isAreaSourceKind(source)) {
        problems.push(areaProblem('unknown_source', 'A canonical output or unknown name cannot be used as a raw source.', output, String(source)));
      } else {
        // The pre-filter API's bare source lookup is unit-scoped. Normalize it
        // before selection as well as provenance so an exact unfiltered entry
        // collected for another rule cannot make this legacy lookup any-scope.
        const selector: AreaSourceSelector = rule.method === undefined && rule.scope === undefined
          ? { scope: 'unit' }
          : { method: rule.method, scope: rule.scope };
        const selected = selectedAreaSource(sources, source, selector);
        values[output] = selected.value;
        outputs[output] = {
          value: selected.value,
          method: 'source',
          source,
          sourceMethod: rule.method ?? null,
          sourceScope: selector.scope ?? null,
          readingIds: selected.readingIds,
          formula: null,
        };
        reportSourceProblems(source, selector);
        if (selected.value === null) problems.push(areaProblem('missing_input', `No resolved raw source: ${source}.`, output, source));
      }
    } else if (rule.mode === 'manual') {
      outputs[output] = { value: rule.value, method: 'manual', source: null, sourceMethod: null, sourceScope: null, readingIds: [], formula: null };
      if (rule.value === null) {
        problems.push(areaProblem('missing_input', `No manual value for ${output}.`, output));
      } else {
        const invalid = validateSquareMeters(rule.value, output);
        if (invalid) problems.push({ ...invalid, output });
        else values[output] = rule.value;
      }
    } else {
      outputs[output] = { value: null, method: 'formula', source: null, sourceMethod: null, sourceScope: null, readingIds: [], formula: rule.formula };
      const parsed = parseAreaFormula(rule.formula);
      if (!parsed.ok) {
        problems.push({ ...parsed.problem, output });
      } else {
        for (const dependency of parsed.dependencies) {
          if (isCanonicalAreaOutput(dependency)) visit(dependency);
          else if (!isAreaSourceKind(dependency)) problems.push(areaProblem('unknown_identifier', `Unknown area name: ${dependency}.`, output, dependency));
        }
        const variables: Partial<Record<AreaFormulaVariable, number | null>> = { ...sources.values, ...values };
        const result = evaluateAreaFormula(parsed.expression, variables, output);
        values[output] = result.value;
        outputs[output] = { ...outputs[output], value: result.value };
        problems.push(...result.problems);
      }
    }
    state[output] = 'done';
  };

  for (const output of CANONICAL_AREA_OUTPUTS) visit(output);
  return { values, outputs, problems, priceBasis: selectPriceBasis(rules.priceBasis, values, input.unitArea) };
}
