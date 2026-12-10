import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { EMPTY_COMPANY_PROFILE } from '../../../src/lib/companyProfile/format.js';
import { DEFAULT_ASSISTANT_SETTINGS, type AssistantSettings } from '../../../src/lib/whatsappAgent/settings.js';
import { DEFAULT_ASSISTANT_RULES } from '../../../src/lib/whatsappAgent/rules.js';
import { PROMPT_PART_SEPARATOR, appSystemPrompt, companyPart, coreRules, toolGuidance } from './prompt.js';
import { AGENT_TOOLS, TOOL_GUIDANCE } from './tools.js';
import { REGISTRY } from './registry.js';

/**
 * Board step 4-7: the prompt was split into core rules, tool guidance and company settings.
 * The fixture is the whole old prompt (commit f498ab32) for the default settings and an empty
 * company profile. Every sentence of it must still be in the new prompt, word for word, unless
 * it is listed in DELIBERATE with the reason and what replaced it.
 */
const OLD = readFileSync(fileURLToPath(new URL('./__fixtures__/prompt-before-4-7.txt', import.meta.url)), 'utf8');

const DELIBERATE: Record<string, { why: string; now: string[] }> = {
  'Renting, selling their own property, a job or a company offering a service is not buying a home: handoff_to_rep with reason not_buying and one polite short line that this line serves home buyers.': {
    why: 'Replay of 100 real chats (9 Dec): the model wrote its own refusal 71 times in 10 chats. The server now sends one fixed line once and flags the chat to a person; investors stay buyers.',
    now: ['call handoff_to_rep with reason not_buying. The server sends one fixed polite line once and a person takes the chat', 'Someone who buys to live in, to invest, to rent out or to resell is a buyer, never not_buying.'],
  },
  'Do not say a colleague will contact them.': {
    why: 'The fixed line (brain.ts NOT_BUYING_LINE) now says the message was passed to the team, which is true: the chat becomes a task for a person.',
    now: ['write nothing of your own about it'],
  },
  'Visits: agree an approved project, a real date and an exact time in local time (UTC+3), one question at a time, using now for tomorrow or a weekday.': {
    why: 'The time zone is company data, so it moved out of the shared core into the company part; the core points to it.',
    now: [
      'Visits: agree an approved project, a real date and an exact time in local time (the company\'s time zone, under VISIT TIME below), one question at a time, using now for tomorrow or a weekday.',
      'VISIT TIME\nVisits use an exact time in local time (UTC+3).',
    ],
  },
};

/** Lines, then sentences: a full stop followed by a space and a letter, a quote or a tag. */
const sentences = (text: string): string[] =>
  text.split('\n').flatMap((line) => line.split(/(?<=\.)\s+(?=[A-Za-z"'<])/)).map((s) => s.trim()).filter(Boolean);

const settings = (over: Partial<AssistantSettings> = {}): AssistantSettings => ({ ...DEFAULT_ASSISTANT_SETTINGS, ...over });

describe('prompt in three parts (board 4-7)', () => {
  const now = appSystemPrompt(EMPTY_COMPANY_PROFILE, DEFAULT_ASSISTANT_SETTINGS);

  it('keeps every rule sentence of the old prompt for the default settings', () => {
    const old = sentences(OLD);
    expect(old.length).toBeGreaterThanOrEqual(155);
    const missing = old.filter((s) => !now.includes(s) && !DELIBERATE[s]);
    expect(missing).toEqual([]);
    for (const [s, change] of Object.entries(DELIBERATE)) {
      expect(OLD).toContain(s);
      expect(now).not.toContain(s);
      for (const replacement of change.now) expect(now).toContain(replacement);
    }
  });

  it('joins core first, then tool guidance, then the company part', () => {
    const core = coreRules();
    const guide = toolGuidance(AGENT_TOOLS);
    const company = companyPart(DEFAULT_ASSISTANT_SETTINGS, EMPTY_COMPANY_PROFILE);
    expect(now).toBe([core, guide, company].join(PROMPT_PART_SEPARATOR));
    expect(now.startsWith(core)).toBe(true);
  });

  it('gives two companies with different settings a byte-identical core and tool part', () => {
    const a = appSystemPrompt({ ...EMPTY_COMPANY_PROFILE, display_name_en: 'Company A' }, settings({ tone: 'formal', languages: 'ar', qualifying_questions: ['budget'], refused_topics: ['discounts'], broker_policy: 'answer', assistant_name_en: 'Noor' }), DEFAULT_ASSISTANT_RULES);
    const b = appSystemPrompt({ ...EMPTY_COMPANY_PROFILE, display_name_ar: 'شركة ب' }, settings({ tone: 'brief', languages: 'en', qualifying_questions: [], refused_topics: [], broker_policy: 'decline' }), { ...DEFAULT_ASSISTANT_RULES, visit_timezone: 'Asia/Dubai' });
    expect(a).not.toBe(b);
    const shared = coreRules() + PROMPT_PART_SEPARATOR + toolGuidance(AGENT_TOOLS) + PROMPT_PART_SEPARATOR;
    expect(a.startsWith(shared)).toBe(true);
    expect(b.startsWith(shared)).toBe(true);
    expect(Buffer.from(a.slice(0, shared.length))).toEqual(Buffer.from(b.slice(0, shared.length)));
  });

  it('puts nothing a manager can change in the core', () => {
    const core = coreRules();
    for (const t of ['warm', 'saudi', 'formal', 'brief', 'energetic', 'calm', 'expert']) {
      const tonePrompt = appSystemPrompt(EMPTY_COMPANY_PROFILE, settings({ tone: t as AssistantSettings['tone'] }));
      expect(tonePrompt.startsWith(core)).toBe(true);
    }
    expect(core).not.toMatch(/UTC[+-]\d/);
    expect(core).not.toContain('this real-estate developer');
  });

  it('builds tool guidance from the tools offered, in their order', () => {
    const guide = toolGuidance(AGENT_TOOLS);
    const named = AGENT_TOOLS.map((t) => t.name).filter((n) => TOOL_GUIDANCE[n]);
    expect(named.length).toBeGreaterThanOrEqual(5);
    let at = 0;
    for (const n of named) {
      const i = guide.indexOf(TOOL_GUIDANCE[n], at);
      expect(i).toBeGreaterThanOrEqual(at);
      at = i;
    }
    // A registry tool's guidance comes from its own entry, and only when the tool is offered.
    for (const r of REGISTRY.filter((x) => x.guidance)) expect(guide).toContain(r.guidance!);
    expect(toolGuidance(AGENT_TOOLS.filter((t) => t.name !== 'project_location'))).not.toContain('project_location gives its map link');
    expect(toolGuidance([])).toBe('');
    // Guidance never travels inside the tool definitions sent to the model.
    expect(AGENT_TOOLS.every((t) => !('guidance' in t))).toBe(true);
  });
});
