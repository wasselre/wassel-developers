import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { checkRepository } from './check-json-imports.mjs';

const temporaryRoots = [];
const exceptionsFile = 'scripts/product/json-import-exceptions.json';
const exceptionReason = 'replaced by the AI services release (build-ai)';

function fixture(files) {
  const root = mkdtempSync(join(tmpdir(), 'check-json-imports-'));
  temporaryRoots.push(root);
  for (const [file, source] of Object.entries(files)) {
    const path = join(root, file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, source);
  }
  return root;
}

function exceptions(...entries) {
  return JSON.stringify({ exceptions: entries }, null, 2);
}

afterEach(() => {
  for (const root of temporaryRoots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const rejectedForms = [
  {
    name: 'static import attributes',
    file: 'src/import.ts',
    source: "import modules from '../../config/modules.json' with { type: 'json' };\n",
    line: 1,
  },
  {
    name: 'compact static import attributes',
    file: 'api/import.mjs',
    source: 'import config from "../config/x.json" with {type:"json"};\n',
    line: 1,
  },
  {
    name: 'legacy export-from assertions',
    file: 'config/assert.ts',
    source: "export { default as config } from './x.json' assert { type: 'json' };\n",
    line: 1,
  },
  {
    name: 'multiline import attributes',
    file: 'middleware.ts',
    source: "import config from './config/x.json'\n  with {\n    type: 'json',\n  };\n",
    line: 2,
  },
  {
    name: 'multiline export-from attributes',
    file: 'src/reexport.tsx',
    source: "export * from './x.json'\n  with {\n    type: \"json\"\n  };\n",
    line: 2,
  },
  {
    name: 'dynamic import options',
    file: 'api/dynamic.js',
    source: "const load = (path) => import(path, { with: { type: 'json' } });\n",
    line: 1,
  },
  {
    name: 'multiline dynamic import options',
    file: 'src/dynamic.mts',
    source: "export const load = (path: string) => import(\n  path,\n  {\n    with: { type: 'json' },\n  },\n);\n",
    line: 4,
  },
  {
    name: 'side-effect imports in test files',
    file: 'src/side-effect.test.ts',
    source: "import './x.json' with { type: 'json' };\n",
    line: 1,
  },
];

describe('JSON import attribute check', () => {
  it('passes on the real tree', () => {
    expect(checkRepository(process.cwd())).toEqual([]);
  }, 60_000);

  it.each(rejectedForms)('rejects $name', ({ file, source, line }) => {
    const problems = checkRepository(fixture({ [file]: source }));
    expect(problems).toHaveLength(1);
    expect(problems[0].startsWith(`${file}:${line}: `)).toBe(true);
    expect(problems[0]).toContain('read the JSON through a generated TypeScript module: config/runtimeBindings.ts, config/moduleBindings.ts, or src/lib/isolation/instagramConfig.ts');
  });

  it('accepts plain browser imports and ignores comments, strings, scripts, tests, and skipped directories', () => {
    const rejected = "import config from './x.json' with { type: 'json' };";
    const root = fixture({
      'src/plain.ts': `import config from '../config/x.json';\nconst example = ${JSON.stringify(rejected)};\n// ${rejected}\nexport const load = (path: string) => import(path);\n`,
      'api/plain.test.ts': "import config from '../config/x.json';\n",
      'scripts/not-scanned.ts': rejected,
      'src/node_modules/pkg/index.ts': rejected,
      'api/dist/output.js': rejected,
      'config/nested/not-scanned.ts': rejected,
    });
    expect(checkRepository(root)).toEqual([]);
  });
});

describe('server-reachable JSON imports', () => {
  it('rejects a bare import reached transitively from api through relative and alias imports', () => {
    const root = fixture({
      'api/entry.ts': "import './handler.js';\n",
      'api/handler.ts': "import '@/lib/serverConfig.js';\n",
      'src/lib/serverConfig.ts': "import config from '../../config/server.json';\nexport default config;\n",
      'config/server.json': '{}\n',
    });
    const problems = checkRepository(root);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('src/lib/serverConfig.ts:1: server-reachable import of config/server.json');
  });

  it('allows the same import when it is reachable only from the browser', () => {
    const root = fixture({
      'src/browser.ts': "import config from '../config/browser.json';\nexport default config;\n",
      'config/browser.json': '{}\n',
    });
    expect(checkRepository(root)).toEqual([]);
  });

  it('allows a listed current offender', () => {
    const root = fixture({
      'api/entry.ts': "import config from '../config/server.json';\nexport default config;\n",
      'config/server.json': '{}\n',
      [exceptionsFile]: exceptions({ file: 'api/entry.ts', json: 'config/server.json', reason: exceptionReason }),
    });
    expect(checkRepository(root)).toEqual([]);
  });

  it('rejects a stale exception after its import is removed', () => {
    const root = fixture({
      'api/entry.ts': 'export const replacement = true;\n',
      [exceptionsFile]: exceptions({ file: 'api/entry.ts', json: 'config/server.json', reason: exceptionReason }),
    });
    const problems = checkRepository(root);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('stale exception for api/entry.ts importing config/server.json; remove the entry');
  });

  it('rejects a dynamic JSON import from middleware', () => {
    const root = fixture({
      'middleware.ts': "export const load = () => import('./config/server.json');\n",
      'config/server.json': '{}\n',
    });
    const problems = checkRepository(root);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('middleware.ts:1: server-reachable import of config/server.json');
  });

  it('rejects attributes in a helper outside api reached from an api file', () => {
    const root = fixture({
      'api/entry.ts': "import '../supabase/functions/_shared/hatif.js';\n",
      'supabase/functions/_shared/hatif.ts': "import config from '../../../config/telephony.json' with { type: 'json' };\nexport default config;\n",
      'config/telephony.json': '{}\n',
    });
    const problems = checkRepository(root);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain("supabase/functions/_shared/hatif.ts:1: JSON import attributes are rejected by Vercel's function bundler");
  });

  it('rejects a bare JSON import in a helper outside api reached from an api file', () => {
    const root = fixture({
      'api/entry.ts': "import '../worker/src/serverConfig.js';\n",
      'worker/src/serverConfig.ts': "import config from '../../config/server.json';\nexport default config;\n",
      'config/server.json': '{}\n',
    });
    const problems = checkRepository(root);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('worker/src/serverConfig.ts:1: server-reachable import of config/server.json');
  });
});

describe('browser and Deno reachability', () => {
  it('rejects attributes in a cross-directory helper reached from the browser', () => {
    const root = fixture({
      'src/main.tsx': "import '../worker/src/browserHelper.js';\n",
      'worker/src/browserHelper.ts': "import config from '../../config/browser.json' with { type: 'json' };\nexport default config;\n",
      'config/browser.json': '{}\n',
    });
    const problems = checkRepository(root);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain("worker/src/browserHelper.ts:1: JSON import attributes are rejected by Vercel's function bundler");
  });

  it('leaves an unreached Deno-only function alone', () => {
    const root = fixture({
      'supabase/functions/deno-only/index.ts': "import config from '../../../config/telephony.json' with { type: 'json' };\nexport default config;\n",
      'config/telephony.json': '{}\n',
    });
    expect(checkRepository(root)).toEqual([]);
  });
});
