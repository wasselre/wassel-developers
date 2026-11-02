/**
 * Release records: one JSON file per release in the ignored .fleet/releases folder, written as
 * the release goes, so an interrupted, paused or stopped release says exactly where it is. Each
 * company also keeps its own row in fleet.releases (lib/apply.mjs). No secrets go in a record.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { sha256 } from './chain.mjs';

export const RECORDS_DIR = '.fleet/releases';

/** Stages: paused waits for a person; stopped waits for a recorded decision; released is done. */
export const UNFINISHED = new Set(['test', 'paused', 'others']);

export function fileRecords(dir = RECORDS_DIR) {
  const path = (id) => join(dir, `${id}.json`);
  return {
    dir,
    latest() {
      if (!existsSync(dir)) return null;
      const name = readdirSync(dir).filter((file) => file.endsWith('.json')).sort().at(-1);
      return name ? JSON.parse(readFileSync(join(dir, name), 'utf8')) : null;
    },
    save(record) {
      mkdirSync(dir, { recursive: true });
      // Written whole and renamed, so a crash never leaves half a record.
      writeFileSync(`${path(record.id)}.tmp`, `${JSON.stringify(record, null, 2)}\n`);
      renameSync(`${path(record.id)}.tmp`, path(record.id));
      return path(record.id);
    },
  };
}

/** Records kept in memory, for the tests. */
export function memoryRecords() {
  const saved = new Map();
  return {
    saved,
    latest: () => [...saved.values()].sort((a, b) => a.id.localeCompare(b.id)).at(-1) ?? null,
    save: (record) => { saved.set(record.id, structuredClone(record)); return record.id; },
  };
}

export const releaseId = (at, sha) => `${at.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z')}-${sha.slice(0, 12)}`;

/** One digest for the whole chain at this commit: every file name with its hash. */
export const chainDigest = (chain) => sha256(chain.map((entry) => `${entry.file} ${entry.sha256}`).join('\n'));

/** Config files that hold data rather than switches: the sales catalogue's flags are not capabilities. */
const NOT_SWITCHES = new Set(['sales-catalog.json']);

/** Every on/off switch in config/*.json, as dotted paths: what the code at this commit allows. */
export function codeSwitches(dir = 'config') {
  const switches = {};
  const walk = (value, path) => {
    if (typeof value === 'boolean') switches[path] = value;
    else if (value && typeof value === 'object' && !Array.isArray(value)) for (const [key, inner] of Object.entries(value)) walk(inner, `${path}.${key}`);
  };
  for (const file of readdirSync(dir).filter((name) => name.endsWith('.json') && !NOT_SWITCHES.has(name)).sort()) {
    walk(JSON.parse(readFileSync(join(dir, file), 'utf8')), file.replace(/\.json$/, ''));
  }
  return switches;
}
