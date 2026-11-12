// Snapshot-consistent dump counts with a fake psql process; no provider, credentials or network.
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { openCompanyDumpSnapshot } from './backup-nightly.mjs';

describe('database dump snapshot session', () => {
  it('exports, counts and closes through one repeatable-read psql session', async () => {
    const queries = [];
    const processes = [];
    const spawnImpl = (command, args, options) => {
      const child = new EventEmitter();
      child.command = command;
      child.args = args;
      child.options = options;
      child.stdin = new PassThrough();
      child.stdout = new PassThrough();
      child.stderr = new PassThrough();
      child.stdin.on('data', (chunk) => {
        const sql = chunk.toString();
        queries.push(sql);
        const marker = sql.match(/SELECT '(wassel-snapshot-[^']+)'/)?.[1];
        if (!marker) return;
        const rows = sql.includes('pg_export_snapshot()')
          ? [{ id: 'synthetic-exported-snapshot' }]
          : sql.includes('FROM pg_class')
            ? [{ schema: 'auth', name: 'users' }]
            : [{ t: '"auth"."users"', n: 2 }];
        child.stdout.write(`${marker}${JSON.stringify(rows)}\n`);
      });
      child.stdin.on('end', () => { child.emit('close', 0); });
      processes.push(child);
      return child;
    };

    const snapshot = await openCompanyDumpSnapshot({
      company: { slug: 'synthetic-one', ref: 'fakeabcdefghijklmnop1', region: 'ap-south-1' },
      password: 'synthetic-db-password', spawnImpl, baseEnv: { PATH: '/synthetic' },
    });
    expect(processes).toHaveLength(1);
    expect(processes[0].command).toBe('psql');
    const databaseUrl = processes[0].args[processes[0].args.indexOf('--dbname') + 1];
    expect(databaseUrl).toBe('postgresql://postgres.fakeabcdefghijklmnop1@aws-0-ap-south-1.pooler.supabase.com:5432/postgres');
    expect(new URL(databaseUrl).port).toBe('5432');
    expect(processes[0].args.join(' ')).not.toContain('synthetic-db-password');
    expect(processes[0].options.env.PGPASSWORD).toBe('synthetic-db-password');
    expect(queries[0]).toContain('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;');
    expect(queries[0]).toContain('pg_export_snapshot()');
    expect(queries.slice(1)).toHaveLength(2);
    expect(queries.slice(1).every((sql) => sql.includes('wassel-snapshot-'))).toBe(true);
    expect(snapshot).toMatchObject({
      id: 'synthetic-exported-snapshot', counts: { auth: { users: 2 } },
    });

    await snapshot.close();
    expect(queries.at(-1)).toBe('ROLLBACK;\n');
  });
});
