/**
 * Property management papers are marked where they are uploaded, so File AI never queues them
 * (20261201100000_file_ai_skips_pm_papers.sql). The database also drops a paper once it is attached;
 * the mark is what keeps a fresh upload from being read in the seconds before it is attached.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

const { uploadFile } = vi.hoisted(() => ({ uploadFile: vi.fn(async (_file: File, _opts: Record<string, unknown>) => ({ id: 'file-1' })) }));
vi.mock('@/lib/files/client', () => ({ uploadFile, signDownloadUrl: vi.fn() }));
vi.mock('@/lib/supabase', () => ({ supabase: null }));

const sources = (dir: string): string[] => readdirSync(dir).flatMap((name) => {
  const path = join(dir, name);
  if (statSync(path).isDirectory()) return sources(path);
  return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
});

describe('property management uploads', () => {
  it('mark every paper as coming from property management', async () => {
    const { supabasePmApi } = await import('./api');
    const file = new File(['%PDF'], 'lease.pdf', { type: 'application/pdf' });
    await expect(supabasePmApi.upload(file)).resolves.toBe('file-1');
    expect(uploadFile).toHaveBeenCalledWith(file, { origin: 'property_management' });
  });

  it('go through that one marked upload from every property screen', () => {
    const calls = [...sources('src/lib/propertyManagement'), ...sources('src/pages/PropertyManagement')]
      .flatMap((path) => [...readFileSync(path, 'utf8').matchAll(/uploadFile\(([^)]*)\)/g)].map((m) => `${path}: ${m[1]}`));
    expect(calls).toHaveLength(1);
    expect(calls[0]).toContain("origin: 'property_management'");
  });

  it('use an origin the database accepts, and the database accepts every origin the app knows', async () => {
    const { FILE_ORIGINS } = await import('@/lib/files/libraryUrl');
    const dir = 'supabase/migrations/';
    const latest = readdirSync(dir).sort().map((name) => readFileSync(dir + name, 'utf8'))
      .flatMap((sql) => [...sql.matchAll(/files_origin_chk"?\s+CHECK\s*\(\s*\(?\s*origin\s*=\s*ANY\s*\(\s*ARRAY\[([^\]]+)\]/gi)].map((m) => m[1] ?? ''))
      .pop() ?? '';
    const allowed = [...latest.matchAll(/'([a-z_]+)'/g)].map((m) => m[1]);
    expect(allowed).toContain('property_management');
    expect([...allowed].sort()).toEqual([...FILE_ORIGINS].sort());
  });
});
