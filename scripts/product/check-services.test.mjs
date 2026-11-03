import { describe, expect, it } from 'vitest';
import { checkRepository, guarded, namedPaths, served, serviceProblems } from './check-services.mjs';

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

describe('this repository', () => {
  // Reads every source file, so it needs longer than the default while the whole suite runs.
  it('has every call served or decided', () => {
    expect(checkRepository(process.cwd())).toEqual([]);
  }, 60_000);
});
