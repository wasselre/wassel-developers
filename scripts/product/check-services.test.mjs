import { describe, expect, it } from 'vitest';
import {
  APPROVED_PROVIDER_FILES, checkRepository, guarded, mayNameProvider, namedPaths, parsedProviderProblems, providerProblems, served,
  serviceProblems,
} from './check-services.mjs';

const entries = ['api/version.ts', 'api/haberchat/chats/[wid].ts', 'api/maqsam/session.ts'];
const check = (input) => serviceProblems({ guardedList: [], behind: {}, guardSource: '', ...input });

describe('the paths in code', () => {
  it('reads strings and template literals, and skips comments', () => {
    const source = "fetch('/api/one');\nfetch(`/api/two/${id}`);\n// fetch('/api/three');\n * see /api/four";
    expect([...namedPaths(source)]).toEqual(['/api/one', '/api/two/']);
  });
  it('matches an exact entry, a dynamic segment and a prefix', () => {
    expect(served('/api/version', entries)).toBe(true);
    expect(served('/api/haberchat/chats/123', entries)).toBe(true);
    expect(served('/api/maqsam/', entries)).toBe(true);
    expect(served('/api/missing', entries)).toBe(false);
  });
  it('knows a guard by its forms', () => {
    expect(guarded('/api/a', "serviceOn('/api/a')")).toBe(true);
    expect(guarded('/api/a', '<RequireService path="/api/a">')).toBe(true);
    expect(guarded('/api/a', "service: '/api/a',")).toBe(true);
    expect(guarded('/api/a', "trigger_workflow: '/api/a',")).toBe(true);
    expect(guarded('/api/a', "fetch('/api/a')")).toBe(false);
  });
});

describe('what fails', () => {
  it('a call to a service with no entry that nobody decided on', () => {
    const problems = check({ called: new Set(['/api/version', '/api/new']), entries });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('/api/new is called');
  });
  it('a guarded path no guard names', () => {
    expect(check({ called: new Set(['/api/a']), entries, guardedList: ['/api/a'] })).toEqual(['/api/a is on GUARDED but no guard names it']);
  });
  it('a listed path that has an entry again, and one nothing calls', () => {
    const problems = check({ called: new Set(['/api/version']), entries, behind: { '/api/version': 'x', '/api/gone': 'y' } });
    expect(problems).toEqual([
      '/api/version has an entry point again, so it no longer belongs on the list',
      '/api/gone is listed but nothing the app loads calls it',
    ]);
  });
  it('passes a call that is served or decided', () => {
    const called = new Set(['/api/version', '/api/a', '/api/b']);
    expect(check({ called, entries, guardedList: ['/api/a'], behind: { '/api/b': 'why' }, guardSource: "serviceOn('/api/a')" })).toEqual([]);
  });
});

describe('direct AI provider access', () => {
  it('rejects raw Anthropic construction outside a tracked client', () => {
    const problems = providerProblems('const client = new Anthropic({ apiKey });', 'worker/src/example.ts');
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('worker/src/example.ts:1: raw new Anthropic(...)');
  });

  it('accepts a constructor directly nested in the tracked client', () => {
    expect(providerProblems(
      "const client = trackedAnthropic(new Anthropic({ apiKey }), { area: 'sales', callSite: 'example' });",
      'worker/src/example.ts',
    )).toEqual([]);
  });

  it('rejects direct and dynamic Anthropic/fal fetches', () => {
    const source = `
      const origin = process.env.AI_ORIGIN ?? 'https://api.anthropic.com';
      await fetch(\`${'${origin}'}/v1/messages\`);
      await fetchImpl('https://queue.fal.run/model', {});
    `;
    const problems = providerProblems(source, 'worker/src/example.ts');
    expect(problems).toHaveLength(2);
    expect(problems[0]).toContain('raw fetch(...)');
    expect(problems[1]).toContain('raw fetchImpl(...)');
  });

  it('ignores comments, tests, __tests__, and provider URL constants without network calls', () => {
    const source = `
      // new Anthropic({}); fetch('https://api.anthropic.com/v1/messages');
      const documentedOrigin = 'https://queue.fal.run';
    `;
    expect(providerProblems(source, 'worker/src/example.ts')).toEqual([]);
    expect(providerProblems('new Anthropic({});', 'worker/src/example.test.ts')).toEqual([]);
    expect(providerProblems('new Anthropic({});', 'worker/src/__tests__/example.ts')).toEqual([]);
  });

  it('accepts only explicitly approved budget-owning or diagnostic adapters', () => {
    const source = "new Anthropic({}); fetch('https://api.anthropic.com/v1/messages');";
    expect(providerProblems(source, 'worker/src/imageGen.ts')).toEqual([]);
    expect(providerProblems(source, 'worker/src/ai/providers/anthropic.ts')).toEqual([]);
    expect(providerProblems(source, 'scripts/file-ai/verify-provider-access.mjs')).toEqual([]);
    expect(APPROVED_PROVIDER_FILES['scripts/fleet/lib/aiBilling.mjs']).toContain('no inference');
  });

  it('rejects a stream on a tracked client outside the stream wrapper', () => {
    const source = `
      const client = trackedAnthropic(new Anthropic({}), ref);
      const turn = () => client.messages.stream({ model: 'claude-opus-5-5' });
      await turn().finalMessage();
    `;
    const problems = providerProblems(source, 'worker/src/example.ts');
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('.stream(...) on a trackedAnthropic client');
    expect(providerProblems(
      "await trackedAnthropic(new Anthropic({}), ref).messages.stream({ model: 'claude-opus-5-5' });",
      'worker/src/example.ts',
    )).toHaveLength(1);
  });

  it('accepts inline and named factories owned by the stream wrapper', () => {
    const source = `
      const client = trackedAnthropic(new Anthropic({}), ref);
      await trackedAnthropicStream(ref, () => client.messages.stream({ model: 'claude-opus-5-5' }));
      await trackedAnthropicStream(ref, () => trackedAnthropic(new Anthropic({}), ref).messages.stream({ model: 'claude-opus-5-5' }));
      const createTurn = () => (client.beta.messages as unknown as BetaMessages).stream({ model: 'claude-opus-5-5' });
      await trackedAnthropicStream(ref, createTurn, consume);
    `;
    expect(providerProblems(source, 'worker/src/example.ts')).toEqual([]);
  });

  it('rejects fetch URLs built from Anthropic or fal environment values', () => {
    const source = `
      const base = process.env.FAL_BASE_URL ?? 'https://models.example.test';
      await fetch(\`${'${base}'}/model\`);
      await fetchImpl(process.env['ANTHROPIC_BASE_URL'] + '/v1/messages');
    `;
    const problems = providerProblems(source, 'worker/src/example.ts');
    expect(problems).toHaveLength(2);
    expect(problems.every((line) => line.includes('provider environment URL'))).toBe(true);
  });

  it('does not mistake an environment API key in headers for a provider URL', () => {
    const source = `
      const key = process.env.FAL_KEY;
      await fetch('/api/ai', { headers: { Authorization: key } });
    `;
    expect(providerProblems(source, 'worker/src/example.ts')).toEqual([]);
  });
});

describe('the text read before parsing', () => {
  it('parses a text that names a provider, and skips one that cannot', () => {
    expect(mayNameProvider('new Anthropic({});')).toBe(true);
    expect(mayNameProvider('const client = trackedAnthropic(base, ref);')).toBe(true);
    expect(mayNameProvider("await fetch('https://api.anthropic.com/v1/messages');")).toBe(true);
    expect(mayNameProvider("await fetchImpl('https://queue.fal.run/model');")).toBe(true);
    expect(mayNameProvider('await fetch(process.env.FAL_BASE_URL);')).toBe(true);
    expect(mayNameProvider("await fetch(process.env['ANTHROPIC_BASE_URL']);")).toBe(true);
    expect(mayNameProvider("await fetch('/api/version');")).toBe(false);
    expect(mayNameProvider("const origin = 'https://queue.fal.run';")).toBe(false);
    expect(mayNameProvider('const a = 1;')).toBe(false);
  });

  it('parses a text with any escape that makes another character', () => {
    for (const escape of ['\\u0041', '\\u{41}', '\\x41', '\\101', '\\\n', '\\\r\n', '\\\u2028', '\\\u2029']) {
      expect(mayNameProvider(`const text = 'a${escape}b';`), JSON.stringify(escape)).toBe(true);
    }
  });

  it('reads a backslash before an ordinary character as that character', () => {
    expect(mayNameProvider("await fetch('https://queue\\.fal\\.run/model');")).toBe(true);
    expect(mayNameProvider("await fetch('https://api.\\anthropic.com/v1/messages');")).toBe(true);
    expect(mayNameProvider("await fetch(process.env['F\\AL_BASE_URL']);")).toBe(true);
    expect(mayNameProvider("const client = new \\Anthropic({});")).toBe(true);
    expect(mayNameProvider("await fetch('/api\\.version');")).toBe(false);
  });

  // Each of these is reported by the parse; the text read first must let every one through (RV-CS-1, BW-1).
  const spelled = [
    'const client = new \\u0041nthropic({});',
    "await fetch('https://queue.fal\\x2erun/model');",
    "await fetch('https://queue.fal.\\\nrun/model');",
    "await fetch('https://queue.fal\\056run/model');",
    'await f\\u0065tch(process.env.F\\u0041L_URL);',
    "await fetch('https://queue\\.fal\\.run/model');",
    'await fetch(`https://queue.fal\\.run/${model}`);',
    "await fetch('https://api.\\anthropic.com/v1/messages');",
    "await fetch(process.env['F\\AL_BASE_URL']);",
    "const url = process.env['ANTH\\ROPIC_URL']; await fetch(url);",
  ];

  it('still finds a provider call spelled with escapes', () => {
    for (const source of spelled) {
      const problems = providerProblems(source, 'worker/src/example.js');
      expect(problems, source).toHaveLength(1);
      expect(problems[0], source).toMatch(/raw (new Anthropic|fetch)\(\.\.\.\)/);
    }
  });

  it('skips only texts whose parse finds nothing', () => {
    const texts = [
      ...spelled,
      'new Anthropic({});',
      'const client = trackedAnthropic(new Anthropic({}), ref);\nawait client.messages.stream({});',
      "await fetchImpl('https://queue.fal.run/model', {});",
      "const origin = process.env.AI_ORIGIN ?? 'https://api.anthropic.com';\nawait fetch(`${origin}/v1/messages`);",
      "const key = process.env.FAL_KEY;\nawait fetch('/api/ai', { headers: { Authorization: key } });",
      "await fetch('/api/version');",
      "const pattern = /\\d+\\.\\w+/; const tab = '\\t';",
      'const a = 1;',
    ];
    for (const source of texts) {
      for (const file of ['worker/src/example.ts', 'worker/src/example.js', 'src/example.tsx']) {
        expect(providerProblems(source, file, {}), `${file}: ${source}`).toEqual(parsedProviderProblems(source, file));
      }
    }
  });
});

describe('this repository', () => {
  // Reads every source file and parses those that may name a provider (mayNameProvider), so it needs longer than
  // the default while the whole suite runs.
  it('has every call served or decided', () => {
    expect(checkRepository(process.cwd())).toEqual([]);
  }, 60_000);
});
