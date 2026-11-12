// The AI worker is built with the repository root as its context (scripts/fleet/lib/deploy.mjs), so
// infra/ai-worker/.dockerignore must be an allowlist (release review RV7-1): everything left out, only
// what infra/ai-worker/Dockerfile copies brought back, and no .env*, .fleet, secrets or .kimi* file ever
// sent to Fly's builder. This reads only the Dockerfile, the ignore file and git's list of file names.
import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const ignorePath = join(root, 'infra/ai-worker/.dockerignore');
const dockerfile = readFileSync(join(root, 'infra/ai-worker/Dockerfile'), 'utf8');

/** The ignore file's rules in order: { negate, re }. Comments and blank lines are skipped. */
export function parseRules(text) {
  return text.split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#')).map((line) => {
    const negate = line.startsWith('!');
    const pattern = (negate ? line.slice(1) : line).replace(/^\/+|\/+$/g, '');
    let re = '';
    for (let i = 0; i < pattern.length; i++) {
      const c = pattern[i];
      if (c === '*' && pattern[i + 1] === '*') {
        i++;
        if (pattern[i + 1] === '/') { i++; re += '(?:.*/)?'; } else re += '.*';
      } else if (c === '*') re += '[^/]*';
      else if (c === '?') re += '[^/]';
      else re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
    }
    return { line, negate, re: new RegExp(`^${re}$`) };
  });
}

/**
 * Docker's rule: the last matching rule wins, and a rule also matches everything inside a folder it
 * matches (BuildKit's parent matching). True when the path is sent to the builder.
 */
export function sent(rules, path) {
  const parts = path.split('/');
  const candidates = parts.map((_, i) => parts.slice(0, i + 1).join('/'));
  let included = true;
  for (const rule of rules) if (candidates.some((c) => rule.re.test(c))) included = rule.negate;
  return included;
}

/** Every source path the Dockerfile copies from the build context (COPY --from=... is not the context). */
function copiedSources() {
  const text = dockerfile.replace(/\\\n/g, ' ');
  return text.split('\n').map((l) => l.trim()).filter((l) => /^COPY\s/i.test(l) && !/--from=/.test(l))
    .flatMap((l) => l.split(/\s+/).slice(1).filter((t) => !t.startsWith('--')).slice(0, -1));
}

const tracked = (path) => execFileSync('git', ['ls-files', '--', path], { cwd: root, encoding: 'utf8' }).split('\n').filter(Boolean);

describe('infra/ai-worker/.dockerignore', () => {
  it('exists and leaves everything out first', () => {
    expect(existsSync(ignorePath)).toBe(true);
    expect(parseRules(readFileSync(ignorePath, 'utf8'))[0]?.line).toBe('**');
  });

  it('sends every file the Dockerfile copies, and the two build files themselves', () => {
    const rules = parseRules(readFileSync(ignorePath, 'utf8'));
    const sources = copiedSources();
    expect(sources).toContain('worker/src');
    expect(sources).toContain('config/transcription.json');
    expect(sources).toContain('config/studio-brochures.json');
    const files = [...sources.flatMap((s) => { const list = tracked(s); expect(list.length, s).toBeGreaterThan(0); return list; }),
      'infra/ai-worker/Dockerfile', 'infra/ai-worker/.dockerignore'];
    expect(files.filter((f) => !sent(rules, f))).toEqual([]);
  });

  it('copies every lane capability file the worker reads at start', () => {
    const lanes = readFileSync(join(root, 'worker/src/aiWorker/lanes.ts'), 'utf8');
    const configs = [...lanes.matchAll(/config: '([^']+\.json)'/g)].map((m) => `config/${m[1]}`);
    expect(configs.length).toBeGreaterThan(0);
    for (const file of [...configs, 'config/isolation.json']) expect(copiedSources(), file).toContain(file);
  });

  it('never sends a secret file, the checkout or a gitignored folder', () => {
    const text = readFileSync(ignorePath, 'utf8');
    const rules = parseRules(text);
    for (const rule of rules.filter((r) => r.negate)) expect(rule.line).not.toMatch(/\.env|\.fleet|secrets|\.kimi/i);
    for (const path of ['.env', '.env.local', '.env.production', 'worker/.env', 'worker/src/.env', 'worker/src/lane/.env.local',
      'config/.env', '.fleet/registry.json', 'infra/ai-worker/.fleet-acme-1a2b3c4d.toml', 'secrets/bundle.age',
      'worker/src/secrets/key.json', '.kimi/session.json', 'worker/src/.kimi-notes', 'worker/node_modules/x/index.js',
      'worker/dist/aiWorker.js', 'src/main.tsx', 'api/client-summary.ts', 'scripts/fleet/ai-worker.mjs', 'config/whatsapp.json']) {
      expect(sent(rules, path), path).toBe(false);
    }
  });
});
