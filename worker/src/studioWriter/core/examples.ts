// GENERATED from src/lib/studioWriter/core/examples.ts by scripts/sync-writer-core.mjs. Edit that file and re-run the script.
/**
 * Turning past posts into something a writer can learn from. Numbers are hidden so
 * no old price reaches a new post; contact lines, licence lines and the company's
 * own name go, because they teach nothing about how to write.
 */
const AR = 'ء-ي';
export const NUM = '[رقم]';
/** A phone or a licence number: nine digits or more, spaced or not. */
const LONG_NUMBER = /(?:\+|00)?[0-9٠-٩](?:[ \-.]?[0-9٠-٩]){8,}/;
/** The regulator's lines: the ad licence, the commercial register, the advertiser number. */
const LICENCE = new RegExp(
  `ترخيص|رخصة|مرخص|(?<![${AR}])(?:فال|وافي)(?![${AR}])|هيئة العامة للعقار|هيئة العقار|سجل التجاري|سجل تجاري|(?<![${AR}])س\\s?\\.\\s?ت(?![${AR}])|المعلن|رقم الإ?علان`,
);
/** How to reach them. */
const CONTACT = new RegExp(
  `(?<![${AR}])و?(?:لل|ال|ل)?(?:تواصل|استفسار|اتصل|اتصال|هاتف|جوال|واتساب|واتس|رقم الموحد|بريد|ايميل|إيميل)(?![${AR}])`,
);
/** Spelling variants folded for comparing words. */
const fold = (w: string) => w.replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه');
const folded = (words: string[]) => new Set(words.map(fold));
/** Labels with no wording in them: a unit table's column heads, floor names, who-is-who tags. */
const LABEL_WORDS = folded([
  'رقم', 'طابق', 'الطابق', 'المواصفات', 'المساحة', 'جزء', 'خاص', 'إجمالي', 'الأسعار', 'السعر', 'الوحدة', 'النوع',
  'أرضي', 'أول', 'ثاني', 'ثالث', 'ملحق', 'دور', 'الدور', 'المطور', 'المسوق', 'الحصري', 'المالك', 'الملف', 'التعريفي',
]);
/** Words in many company names that say nothing about which company it is. */
const GENERIC_ORG_WORDS = folded([
  'شركة', 'مؤسسة', 'مجموعة', 'العقارية', 'العقاري', 'عقارية', 'عقاري', 'العقارات', 'للعقارات', 'عقارات', 'العقار', 'للعقار',
  'التطوير', 'للتطوير', 'والتطوير', 'تطوير', 'الاستثمار', 'للاستثمار', 'والاستثمار', 'استثمار', 'التسويق', 'للتسويق', 'والتسويق',
  'تسويق', 'القابضة', 'المحدودة', 'المقاولات', 'للمقاولات', 'الوساطة', 'للوساطة', 'العربية', 'السعودية',
]);

const wordsOf = (line: string) => line.split(/[\s|:\-–—•.،,]+/).filter(Boolean);

interface OrgName { patterns: RegExp[]; words: Set<string> }

function orgName(org: string | null | undefined): OrgName {
  const words = org ? wordsOf(org.replace(/ـ/g, '')).filter((w) => /^[ء-ي]+$/.test(w)) : [];
  return {
    patterns: words
      // Four letters at least: a short name is too often an ordinary word.
      .filter((w) => w.length >= 4 && !GENERIC_ORG_WORDS.has(fold(w)))
      .map((w) => new RegExp(`(?<![${AR}])(?:ال|و|ل|ب)?${w}(?![${AR}])`)),
    words: folded(words),
  };
}

function isNoiseLine(line: string, org: OrgName): boolean {
  if (LICENCE.test(line)) return true;
  const words = wordsOf(line);
  if (CONTACT.test(line) && (line.includes(NUM) || words.length <= 3)) return true;
  const plain = words.filter((w) => w !== NUM && /[ء-ي]/.test(w)).map(fold);
  if (plain.every((w) => LABEL_WORDS.has(w))) return true;
  if (plain.every((w) => GENERIC_ORG_WORDS.has(w) || org.words.has(w))) return true;
  return words.length <= 4 && org.patterns.some((re) => re.test(line));
}

/** A post's words, cleaned: links, handles, hashtags and numbers hidden, noise lines dropped, capped. */
export function cleanExampleText(text: string | null | undefined, max: number, opts: { org?: string | null } = {}): string {
  if (!text) return '';
  const org = orgName(opts.org);
  const seen = new Set<string>();
  const kept: string[] = [];
  for (const raw of text.replace(/ـ/g, '').split('\n')) {
    if (LONG_NUMBER.test(raw)) continue;
    const line = raw
      .replace(/https?:\/\/\S+|www\.\S+|\S+\.(?:com|sa|net|org)\S*/gi, ' ')
      .replace(/@[\w.]+/g, ' ')
      .replace(/#[^\s#]+/g, ' ')
      .replace(/[0-9٠-٩][0-9٠-٩,.٬٫/:%٪+-]*/g, NUM)
      .replace(/[ \t‎‏⁦-⁩]+/g, ' ')
      .trim();
    if (line === '') {
      if (kept.length && kept[kept.length - 1] !== '') kept.push('');
      continue;
    }
    // Arabic beyond the hidden numbers: a row of bare numbers is a phone, a table or a date.
    if (!/[ء-ي]/.test(line.split(NUM).join(' '))) continue;
    if (isNoiseLine(line, org) || seen.has(line)) continue;
    seen.add(line);
    kept.push(line);
  }
  const out = kept.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  return out.length > max ? `${out.slice(0, max).trimEnd()}…` : out;
}

/** One post per copy: the same words posted on two platforms count once. */
export function dedupePosts<T extends { slides: string[]; caption: string }>(posts: T[]): T[] {
  const seen = new Set<string>();
  return posts.filter((p) => {
    // Letters and digits only, so a copy with a different dash or space still matches.
    const sig = (p.slides.join('|') || p.caption).replace(/[^\p{L}\p{N}]+/gu, '').slice(0, 160);
    if (!sig || seen.has(sig)) return false;
    seen.add(sig);
    return true;
  });
}

/** Posts a person pasted into one box: a line holding only dashes, or two blank lines, separates them. */
export function splitPastedPosts(text: string, max = 200): string[] {
  return text.replace(/\r\n/g, '\n').split(/\n[ \t]*-{3,}[ \t]*\n|\n[ \t]*\n[ \t]*\n/)
    .map((p) => p.trim()).filter((p) => p.length >= 10).slice(0, max);
}

/** The posts a profile is drafted from: the most liked, then the most recent of the rest. */
export function pickBuildPosts<T extends { likes: number; published_at: string | null }>(posts: T[], liked = 60, recent = 40): T[] {
  const top = [...posts].sort((a, b) => b.likes - a.likes).slice(0, liked);
  const rest = posts.filter((p) => !top.includes(p)).sort((a, b) => String(b.published_at ?? '').localeCompare(String(a.published_at ?? ''))).slice(0, recent);
  return [...top, ...rest];
}

export function median(values: number[]): number | null {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}
