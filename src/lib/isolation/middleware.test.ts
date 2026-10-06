import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import ts from 'typescript';
import middleware from '../../../middleware';
import { apiPathEnabled } from './policy';

describe('deployed foundation routing boundary', () => {
  it('loads the unbundled production module graph in native Node ESM', () => {
    const root = process.cwd();
    // Keep normal package resolution while giving this test an isolated module graph.
    const temporaryRoot = resolve(root, 'node_modules');
    const fixture = mkdtempSync(join(temporaryRoot, '.maqsam-native-'));
    const visited = new Set<string>();
    const emit = (sourcePath: string) => {
      if (visited.has(sourcePath)) return;
      visited.add(sourcePath);
      const local = relative(root, sourcePath);
      if (local.startsWith(`..${sep}`) || local === '..') throw new Error('Import escaped the repository');
      const destination = join(fixture, local.replace(/\.ts$/, '.js'));
      mkdirSync(dirname(destination), { recursive: true });
      const source = readFileSync(sourcePath, 'utf8');
      if (sourcePath.endsWith('.json')) {
        writeFileSync(destination, source);
        return;
      }
      const parsed = ts.createSourceFile(sourcePath, source, ts.ScriptTarget.ESNext, true);
      for (const statement of parsed.statements) {
        if (!ts.isImportDeclaration(statement) || statement.importClause?.isTypeOnly
          || !ts.isStringLiteral(statement.moduleSpecifier)) continue;
        const specifier = statement.moduleSpecifier.text;
        if (!specifier.startsWith('.')) continue;
        const target = resolve(dirname(sourcePath), specifier);
        const candidates = [target.replace(/\.js$/, '.ts'), target, `${target}.ts`, join(target, 'index.ts')];
        const dependency = candidates.find(candidate => existsSync(candidate));
        if (!dependency) throw new Error(`Cannot resolve ${specifier}`);
        emit(dependency);
      }
      // Do not bundle or rewrite specifiers: Vercel's native loader must be able to resolve them.
      writeFileSync(destination, ts.transpileModule(source, {
        compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
      }).outputText);
    };
    try {
      writeFileSync(join(fixture, 'package.json'), '{"type":"module"}');
      emit(resolve(root, 'middleware.ts'));
      const runner = join(fixture, 'check.mjs');
      writeFileSync(runner, `
        import assert from 'node:assert/strict';
        import middleware from './middleware.js';
        globalThis.fetch = () => { throw new Error('Unexpected external request'); };
        const version = middleware(new Request('https://alkhoyool.invalid/api/version'));
        assert.equal(version.status, 200);
        assert.equal((await version.json()).sha, 'aaaaaaaaaaaa');
        for (const route of ['session', 'settings', 'sync-calls', 'recording']) {
          for (const method of ['GET', 'POST']) {
            const result = middleware(new Request('https://alkhoyool.invalid/api/maqsam/' + route, { method }));
            assert.equal(result.status, 503);
            assert.equal((await result.json()).code, 'CAPABILITY_DISABLED');
          }
        }
        console.log('Native ESM routing passed');
      `);
      const result = execFileSync(process.execPath, [runner], {
        encoding: 'utf8', timeout: 15000,
        env: { ...process.env, VERCEL_GIT_COMMIT_SHA: 'a'.repeat(40) },
      });
      expect(result).toContain('Native ESM routing passed');
    } finally {
      const checked = resolve(fixture);
      if (dirname(checked) !== temporaryRoot || !checked.startsWith(join(temporaryRoot, '.maqsam-native-'))) {
        throw new Error('Unsafe temporary cleanup path');
      }
      rmSync(checked, { recursive: true, force: true });
    }
  });

  it('serves deployment metadata and denies integration and unknown routes', async () => {
    for (const path of ['/api/version', '/api/marketing', '/api/haberchat/devices', '/api/unknown', '/api/version/']) {
      const response = middleware(new Request(`https://alkhoyool.invalid${path}`));
      expect(response.status).toBe(apiPathEnabled(path) ? 200 : 503);
      const body = await response.json();
      if (apiPathEnabled(path)) {
        expect(typeof body.sha).toBe('string');
        expect(response.headers.get('cache-control')).toContain('no-store');
      } else expect(body.code).toBe('CAPABILITY_DISABLED');
    }
  });
});
