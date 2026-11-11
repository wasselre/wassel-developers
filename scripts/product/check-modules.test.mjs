import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import modulesJson from '../../config/modules.json';
import { checkRepository, workerLaneInventory } from './check-modules.mjs';

const root = process.cwd();
const cloneManifest = () => JSON.parse(JSON.stringify(modulesJson));

describe('module repository check', () => {
  it('passes on the real tree', () => {
    expect(checkRepository(root)).toEqual([]);
  }, 60_000);

  it('fails on a planted page with no module', () => {
    const manifest = cloneManifest();
    const sales = manifest.modules.find((module) => module.key === 'sales');
    sales.pages = sales.pages.filter((page) => page !== 'sw_clients');
    expect(checkRepository(root, { manifest })).toContain('page sw_clients belongs to no module');
  }, 60_000);

  it('fails on a planted duplicate page owner', () => {
    const manifest = cloneManifest();
    manifest.modules.find((module) => module.key === 'marketing').pages.push('sw_clients');
    expect(checkRepository(root, { manifest })).toContain('page sw_clients belongs to more than one module: sales, marketing');
  }, 60_000);

  it('reports JSON from the command line', () => {
    const result = spawnSync(process.execPath, ['scripts/product/check-modules.mjs', '--json'], { cwd: root, encoding: 'utf8' });
    expect(result.status, result.stderr).toBe(0);
    expect(JSON.parse(result.stdout)).toEqual({ ok: true, problems: [] });
  }, 60_000);
});

describe('worker lane parser', () => {
  it('reads generic, dedicated, and prepared agent lanes', () => {
    const index = readFileSync('worker/src/index.ts', 'utf8');
    const agent = readFileSync('worker/src/appWhatsAppAgent/index.ts', 'utf8');
    const lanes = workerLaneInventory(index, { scripts: { 'start:file-ai': 'node dist/fileAi.js' } }, agent);
    expect(lanes).toContain('pollLoop');
    expect(lanes).toContain('creativeJobsLoop');
    expect(lanes).toContain('fileAi');
    expect(lanes).toContain('drainWhatsAppAgentOnce');
  });
});
