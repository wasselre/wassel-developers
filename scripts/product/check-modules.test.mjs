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

  it('accepts a planned page once it exists without complaining about future paths', () => {
    const manifest = cloneManifest();
    const sales = manifest.modules.find((module) => module.key === 'sales');
    sales.pages = sales.pages.filter((page) => page !== 'sw_clients');
    sales.planned = { pages: ['sw_clients'], configs: ['config/not-built-yet.json'] };
    expect(checkRepository(root, { manifest })).toEqual([]);
  }, 60_000);

  it('accepts planned and current edge functions and rejects duplicate owners', () => {
    const manifest = cloneManifest();
    const calling = manifest.modules.find((module) => module.key === 'calling');
    calling.edgeFunctions = calling.edgeFunctions.filter((name) => name !== 'maqsam-incoming-alerts');
    calling.planned.edgeFunctions.push('maqsam-incoming-alerts');
    expect(checkRepository(root, { manifest })).toEqual([]);
    manifest.modules.find((module) => module.key === 'marketing').edgeFunctions = ['maqsam-auto-import'];
    expect(checkRepository(root, { manifest })).toContain('edge function maqsam-auto-import belongs to more than one module: marketing, calling');
  }, 60_000);

  it('rejects invalid sale categories and unknown requirements', () => {
    const manifest = cloneManifest();
    manifest.modules.find((module) => module.key === 'sales').sale = 'free';
    manifest.modules.find((module) => module.key === 'ai_agent').requires = ['unknown_module'];
    expect(checkRepository(root, { manifest })).toEqual(expect.arrayContaining([
      'module sales has an invalid sale value',
      'module ai_agent requires unknown module unknown_module',
    ]));
  }, 60_000);

  it('requires a valid requirements array', () => {
    const manifest = cloneManifest();
    manifest.modules.find((module) => module.key === 'sales').requires = 'whatsapp_line';
    expect(checkRepository(root, { manifest })).toContain('module sales requires must be an array');
  }, 60_000);

  it('rejects unknown edge-function module mappings', () => {
    const edgeFunctionDeployment = { byCapability: { 'maqsam-auto-import': 'unknown_module' } };
    expect(checkRepository(root, { edgeFunctionDeployment })).toContain(
      'edge function maqsam-auto-import in config/edge-functions.json belongs to unknown module unknown_module',
    );
  }, 60_000);

  it('requires edge functions in the assigned module current or planned inventory', () => {
    const edgeFunctionDeployment = { byCapability: { 'maqsam-auto-import': 'marketing' } };
    expect(checkRepository(root, { edgeFunctionDeployment })).toContain(
      "edge function maqsam-auto-import in config/edge-functions.json is assigned to marketing but missing from that module's current or planned edgeFunctions",
    );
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
