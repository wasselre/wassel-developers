// GENERATED from src/lib/studioWriter/core/claims.ts by scripts/sync-writer-core.mjs. Edit that file and re-run the script.
/**
 * Checks that need no model: every number shown must be a fact's number, and words
 * that make promises (scarcity, readiness, guarantees, drive times, payment terms)
 * need the fact that backs them. A model then checks the meaning, because a valid
 * number can still make a false claim. These checks report; they never rewrite.
 */
export interface GroundingFact {
  key: string;
  /** Rendered Arabic text of the fact. */
  rendered: string;
  value: unknown;
  claimable: boolean;
}

export interface GroundingProblem {
  code: 'number_not_in_facts' | 'needs_fact' | 'forbidden_claim' | 'too_long';
  where: string;
  text: string;
  detail: string;
}

/** The written words in the shape the checks read. */
export interface CheckedCopy {
  project?: string;
  headline: string;
  sub?: string;
  benefits?: string[];
  cta: string;
  caption: string;
}

const NUMBER = /[0-9٠-٩][0-9٠-٩,.٫٬]*/g;

const toWestern = (s: string) => s.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660));

/** Canonical form of a number token: Western digits, no grouping, trimmed trailing zeros. */
export function canonicalNumber(token: string): string {
  const w = toWestern(token).replace(/[٬,]/g, '').replace(/٫/g, '.').replace(/\.$/, '');
  if (!/^\d+(\.\d+)?$/.test(w)) return w;
  const n = Number(w);
  return Number.isFinite(n) ? String(n) : w;
}

export function numbersIn(text: string): string[] {
  return (text.match(NUMBER) ?? []).map(canonicalNumber).filter((n) => n !== '');
}

/** Every number any claimable fact may legitimately show (value and rendered forms). */
export function allowedNumbers(facts: GroundingFact[]): Set<string> {
  const out = new Set<string>();
  for (const f of facts) {
    if (!f.claimable) continue;
    for (const n of numbersIn(f.rendered)) out.add(n);
    const collect = (v: unknown) => {
      if (typeof v === 'number' && Number.isFinite(v)) out.add(canonicalNumber(String(v)));
      else if (typeof v === 'string') numbersIn(v).forEach((n) => out.add(n));
      else if (Array.isArray(v)) v.forEach(collect);
      else if (v && typeof v === 'object') Object.values(v as Record<string, unknown>).forEach(collect);
    };
    collect(f.value);
  }
  return out;
}

/**
 * Promise words and the fact keys that must exist (and be claimable) to use them.
 * A key also matches its per-item facts (`duration` matches `duration:<place>`).
 */
const NEEDS: { pattern: RegExp; facts: string[]; label: string }[] = [
  { pattern: /(آخر|متبق|تبقى|فقط\s+\d|محدود|ينفد|نفاد)/, facts: ['available_units'], label: 'scarcity' },
  { pattern: /(جاهز|استلام فوري|فوري)/, facts: ['readiness'], label: 'ready now' },
  { pattern: /(دفعة|مقدم|أقساط|تقسيط|خطة دفع|بدون دفعة)/, facts: ['payment_plan_summary', 'down_payment_percent'], label: 'payment terms' },
  { pattern: /(دقيقة|دقائق|دقايق)/, facts: ['duration', 'drive_times'], label: 'drive time' },
  { pattern: /(تسليم|موعد الاستلام)/, facts: ['handover_date', 'readiness'], label: 'handover' },
];

function hasFact(claimable: Set<string>, key: string): boolean {
  if (claimable.has(key)) return true;
  for (const k of claimable) if (k.startsWith(`${key}:`)) return true;
  return false;
}

/** Never allowed without a contract to cite. */
const FORBIDDEN = [
  { pattern: /(مضمون|ضمان|نضمن)/, label: 'guarantee' },
  { pattern: /(عائد\s*\d|ربح\s*مضمون|أرباح)/, label: 'return promise' },
  { pattern: /(الأفضل في|الأرخص|رقم ١|رقم 1)/, label: 'superlative' },
  { pattern: /تصور معماري للمشروع/, label: 'render label' },
];

function fieldsOf(copy: CheckedCopy): { where: string; text: string }[] {
  const out: { where: string; text: string }[] = [];
  const add = (where: string, v?: string) => { if (v) out.push({ where, text: v }); };
  add('project', copy.project);
  add('headline', copy.headline);
  add('sub', copy.sub);
  (copy.benefits ?? []).forEach((b, i) => add(`benefits.${i}`, b));
  add('cta', copy.cta);
  add('caption', copy.caption);
  return out;
}

export function checkCopy(copy: CheckedCopy, facts: GroundingFact[]): GroundingProblem[] {
  const problems: GroundingProblem[] = [];
  const allowed = allowedNumbers(facts);
  const claimable = new Set(facts.filter((f) => f.claimable).map((f) => f.key));
  for (const { where, text } of fieldsOf(copy)) {
    for (const n of numbersIn(text)) {
      if (!allowed.has(n)) problems.push({ code: 'number_not_in_facts', where, text, detail: `«${n}» is not a number in the verified facts` });
    }
    for (const rule of NEEDS) {
      if (rule.pattern.test(text) && !rule.facts.some((k) => hasFact(claimable, k))) {
        problems.push({ code: 'needs_fact', where, text, detail: `${rule.label} needs one of: ${rule.facts.join(', ')}` });
      }
    }
    for (const rule of FORBIDDEN) {
      if (rule.pattern.test(text)) problems.push({ code: 'forbidden_claim', where, text, detail: rule.label });
    }
  }
  return problems;
}

/** An organic caption says once where the project stands, the way the facts say it. */
export function statusProblems(caption: string, readiness: string): string[] {
  if (readiness === 'off_plan' && !/على الخارطة|تحت الإنشاء/.test(caption)) {
    return ['say once that the project is off-plan («على الخارطة»), with the delivery date when the facts have it'];
  }
  if (readiness === 'ready' && !/جاهز|استلام فوري/.test(caption)) {
    return ['say once that the project is ready to move in («جاهز للسكن» or «استلام فوري»)'];
  }
  return [];
}
