import { describe, expect, it } from 'vitest';
import {
  CTA_PRESETS, EMPTY_BRAND, EMPTY_BRIEF, POST_GOALS, WRITER_RULES, brandGoals, brandProblems, checkCopy, cleanBrief, cleanExampleText, cleanPieceWords, cleanProfileSpec,
  companyLabel, dedupePosts, median, pickBuildPosts, placeEveryPost, preselectType, profilePiecesToLines, profileProblems, profileShapeIssues, profileWriteSchema, resolveBrand,
  sampleGoals, splitPastedPosts, writerRulesText, type FoundType, type ProfileSpec, type ProfileWords,
} from './index';

const spec = (patch: Partial<ProfileSpec> = {}): ProfileSpec => cleanProfileSpec({
  name_en: 'Feature list', name_ar: 'قائمة المزايا', description_en: 'd', description_ar: 'd',
  job: { goals_suited: ['space', 'price'], default_cta: 'اطلب التفاصيل' },
  design: {
    guide: 'One headline, then a list.',
    pieces: [
      { key: 'headline', label_en: 'Headline', what: 'the idea', count_max: 1, words_max: 4, required: true },
      { key: 'features', label_en: 'Features', what: 'what it has', count_min: 2, count_max: 3, words_max: 3, required: true },
    ],
  },
  caption: { guide: 'Two lines.', lines_min: 1, lines_max: 2, chars_max: 200 },
  ...patch,
});

describe('who the writer writes as', () => {
  it('takes the brand first, then the company profile', () => {
    const b = resolveBrand({ name_en: 'Own Name', website: '' }, { display_name_ar: 'الاسم', display_name_en: 'Profile Name', website: 'https://x.test' });
    expect(b).toMatchObject({ nameEn: 'Own Name', nameAr: 'الاسم', website: 'https://x.test' });
    expect(companyLabel(b)).toBe('Own Name (الاسم)');
  });
  it('works with no company profile at all, and never guesses a name', () => {
    const b = resolveBrand(EMPTY_BRAND, null);
    expect(b.nameEn).toBe('');
    expect(brandProblems(b)).toEqual(['company name']);
    expect(b.ctas).toEqual(CTA_PRESETS);
    expect(brandProblems(resolveBrand({ name_ar: 'الاسم' }, null))).toEqual([]);
  });
  it('switches a goal off and renames another', () => {
    const goals = brandGoals([{ key: 'price', on: false }, { key: 'space', on: true, label_en: 'Room' }]);
    expect(goals.some((g) => g.key === 'price')).toBe(false);
    expect(goals.find((g) => g.key === 'space')?.label_en).toBe('Room');
    expect(goals).toHaveLength(POST_GOALS.length - 1);
  });
  it('writes the company into the rules and adds its own, which can drop nothing', () => {
    const brand = { nameEn: 'Own Name', nameAr: '', rules: [{ ar: '', en: 'Never say villa.' }] };
    const house = writerRulesText('house', brand);
    expect(house).toContain('Name only Own Name');
    expect(house).toContain('- Never say villa.');
    expect(house).not.toContain('{{company}}');
    expect(writerRulesText('facts', brand)).not.toContain('Never say villa.');
    for (const r of WRITER_RULES) expect(house + writerRulesText('facts', brand)).toContain(r.en.split('{{company}}')[0]!.slice(0, 30));
  });
});

describe('a profile', () => {
  it('drops what is not a profile: the caption key, repeats, unknown goals, bad examples', () => {
    const s = cleanProfileSpec({
      name_en: 'a', name_ar: 'ب', job: { goals_suited: ['space', 'space', 'nope'] },
      design: { guide: 'g', pieces: [{ key: 'caption' }, { key: 'One Line', count_max: 99, words_max: 0 }, { key: 'one_line' }] },
      caption: { guide: 'c', lines_max: 3, lines_min: 9 },
      examples: [{ post_id: 'not-an-id' }],
    });
    expect(s.design.pieces.map((p) => p.key)).toEqual(['one_line']);
    expect(s.design.pieces[0]).toMatchObject({ count_max: 12, words_max: 1 });
    expect(s.job.goals_suited).toEqual(['space']);
    expect(s.caption.lines_min).toBe(3);
    expect(s.examples).toEqual([]);
  });
  it('needs both names and its guides, and may have no pieces', () => {
    expect(profileProblems(spec())).toEqual([]);
    expect(profileProblems(cleanProfileSpec({ name_en: 'a' }))).toEqual(['name in both languages', 'caption guide']);
    expect(profileProblems(cleanProfileSpec({ name_en: 'a', name_ar: 'ب', caption: { guide: 'c' } }))).toEqual([]);
    expect(profileProblems(cleanProfileSpec({ name_en: 'a', name_ar: 'ب', caption: { guide: 'c' }, design: { pieces: [{ key: 'x' }] } }))).toEqual(['design guide']);
  });
  it('makes the answer form from its pieces', () => {
    const schema = profileWriteSchema(spec()) as { properties: Record<string, { type: string }>; required: string[]; additionalProperties: boolean };
    expect(schema.properties.headline?.type).toBe('string');
    expect(schema.properties.features?.type).toBe('array');
    expect(schema.required).toEqual(expect.arrayContaining(['headline', 'features', 'caption', 'claims', 'gap']));
    expect(schema.additionalProperties).toBe(false);
  });
  it('checks the words against its shape', () => {
    const good: ProfileWords = { headline: 'سكن قريب', features: ['مسبح خاص', 'حديقة'], caption: 'سطر' };
    expect(profileShapeIssues(spec(), good)).toEqual([]);
    const said = (w: ProfileWords, gap = '') => profileShapeIssues(spec(), w, gap).map((i) => i.en).join(' | ');
    expect(said({ ...good, headline: '' })).toContain('headline is empty');
    // The writer may leave a piece empty when it says why.
    expect(said({ ...good, headline: '' }, 'no fact for headline')).toBe('');
    expect(said({ ...good, features: ['واحد'] })).toContain('1 items');
    expect(said({ ...good, headline: 'كلمة كلمة كلمة كلمة كلمة' })).toContain('5 words');
    expect(said({ ...good, features: ['سكن قريب', 'حديقة'] })).toContain('written twice');
    expect(said({ ...good, caption: 'أ\nب\nج' })).toContain('3 lines');
  });
  it('turns pieces into lines, and takes only its own pieces from a person', () => {
    const pieces = spec().design.pieces;
    expect(profilePiecesToLines(pieces, { headline: ' سكن ', features: ['مسبح', ''] })).toEqual({ headline: 'سكن', sub: '', benefits: ['مسبح'] });
    expect(cleanPieceWords(pieces, { headline: 'سكن', features: ['أ', 'ب', 'ج', 'د'], other: 'x' })).toEqual({ headline: 'سكن', features: ['أ', 'ب', 'ج'] });
  });
  it('ticks usable types with enough posts', () => {
    expect(preselectType({ use_tag: 'usable', posts_with_words: 4 })).toBe(true);
    expect(preselectType({ use_tag: 'usable', posts_with_words: 3 })).toBe(false);
    expect(preselectType({ use_tag: 'company_news', posts_with_words: 40 })).toBe(false);
  });
  it('samples three goals, the suited ones first', () => {
    const goals = sampleGoals(spec());
    expect(goals).toHaveLength(3);
    expect(goals.slice(0, 2)).toEqual(['price', 'space']);
  });
  it('places every post in exactly one type', () => {
    const t = (key: string, posts: string[]): FoundType => ({ key, name_en: key, name_ar: key, definition_en: '', definition_ar: '', how_to_tell: '', typical_structure: '', use_tag: 'usable', posts });
    const out = placeEveryPost([t('Spec Ad', ['P1', 'P2', 'P9']), t('spec-ad', ['P2', 'P3']), t('empty', ['P1'])], [], ['P1', 'P2', 'P3', 'P4']);
    expect(out.map((x) => x.key)).toEqual(['spec_ad', 'spec_ad_2', 'other']);
    expect(out.flatMap((x) => x.posts).sort()).toEqual(['P1', 'P2', 'P3', 'P4']);
  });
});

describe('past posts', () => {
  it('splits pasted posts on a dashed line or two blank lines', () => {
    expect(splitPastedPosts('المنشور الأول طويل\n---\nالمنشور الثاني طويل\n\n\nالمنشور الثالث طويل\n---\nقصير')).toEqual(['المنشور الأول طويل', 'المنشور الثاني طويل', 'المنشور الثالث طويل']);
  });
  it('counts the same words once', () => {
    const p = (caption: string) => ({ slides: [], caption });
    expect(dedupePosts([p('سكن قريب - الآن'), p('سكن قريب الآن'), p('شيء آخر')])).toHaveLength(2);
  });
  it('hides numbers, links and hashtags, and drops contact and licence lines', () => {
    const out = cleanExampleText('شقق بمساحة 120 م\nللتواصل 0551234567\nرقم الترخيص 12345\nزوروا https://x.test/page #وسم\nنحن هنا', 500);
    expect(out).toContain('[رقم]');
    expect(out).not.toMatch(/0551234567|ترخيص|https|#وسم/);
    expect(out).toContain('نحن هنا');
  });
  it('drops a short line that only names the company', () => {
    expect(cleanExampleText('نبني الأجمل\nشركة النخبة العقارية', 500, { org: 'شركة النخبة' })).toBe('نبني الأجمل');
  });
  it('picks the most liked, then the most recent', () => {
    const posts = [{ likes: 1, published_at: '2026-01-01' }, { likes: 9, published_at: '2025-01-01' }, { likes: 2, published_at: '2026-06-01' }];
    expect(pickBuildPosts(posts, 1, 1).map((p) => p.likes)).toEqual([9, 2]);
    expect(median([3, 1, 2])).toBe(2);
    expect(median([])).toBeNull();
  });
});

describe('a brief and a claim', () => {
  it('keeps its text clean, and a profile only by its id', () => {
    const b = cleanBrief({ goals: ['price', 'price', 7], writing_profile_id: 'x', cta: '  احجز  ' });
    expect(b).toMatchObject({ goals: ['price'], cta: 'احجز', writing_profile_id: null });
    expect(cleanBrief(null, { ...EMPTY_BRIEF, focus: 'kept' }).focus).toBe('kept');
  });
  it('flags a number no fact supports', () => {
    const facts = [{ key: 'price_from', rendered: 'يبدأ من 850,000 ريال', value: 850000, claimable: true }];
    const copy = (headline: string) => ({ headline, cta: '', caption: '' });
    expect(checkCopy(copy('يبدأ من 850,000 ريال'), facts)).toEqual([]);
    expect(checkCopy(copy('يبدأ من 900,000 ريال'), facts).map((p) => p.code)).toEqual(['number_not_in_facts']);
  });
});
