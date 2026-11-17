import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * A small in-memory stand-in for the service and caller clients in the B14 route tests: equality, `in`, range
 * filters, ordering, limits, single rows, inserts, upserts on a conflict key, updates and named RPC answers.
 * Test-only; never imported by a route.
 */
type Row = Record<string, unknown>;

export function fakeDb(tables: Record<string, Row[]>, rpcs: Record<string, (args: Row) => unknown> = {}) {
  const calls: { table: string; op: string; value?: unknown }[] = [];
  function query(table: string) {
    const filters: ((row: Row) => boolean)[] = [];
    let op: 'select' | 'upsert' | 'update' | 'insert' = 'select';
    let payload: Row | Row[] | null = null;
    let conflict: string[] = [];
    let ordered: { key: string; ascending: boolean } | null = null;
    let limited: number | null = null;
    const rows = () => (tables[table] ??= []);
    const run = () => {
      if (op === 'upsert' || op === 'insert') {
        const items = Array.isArray(payload) ? payload : [payload!];
        const stored: Row[] = [];
        for (const item of items) {
          const existing = conflict.length ? rows().find(row => conflict.every(key => row[key] === item[key])) : undefined;
          if (existing) stored.push(Object.assign(existing, item));
          else {
            const row = { id: `row-${rows().length + 1}`, created_at: new Date(Date.UTC(2026, 10, 17, 9, rows().length)).toISOString(), ...item };
            rows().push(row);
            stored.push(row);
          }
        }
        calls.push({ table, op, value: payload });
        return { data: stored, error: null };
      }
      let found = rows().filter(row => filters.every(filter => filter(row)));
      if (op === 'update') {
        found.forEach(row => Object.assign(row, payload));
        calls.push({ table, op, value: payload });
        return { data: found, error: null };
      }
      if (ordered) {
        const { key, ascending } = ordered;
        found = [...found].sort((a, b) => String(a[key]).localeCompare(String(b[key])) * (ascending ? 1 : -1));
      }
      if (limited !== null) found = found.slice(0, limited);
      return { data: found, error: null };
    };
    const builder = {
      select: () => builder,
      eq: (key: string, value: unknown) => { filters.push(row => row[key] === value); return builder; },
      is: (key: string, value: unknown) => { filters.push(row => (row[key] ?? null) === value); return builder; },
      in: (key: string, values: unknown[]) => { filters.push(row => values.includes(row[key])); return builder; },
      gte: (key: string, value: string) => { filters.push(row => String(row[key]) >= value); return builder; },
      lte: (key: string, value: string) => { filters.push(row => String(row[key]) <= value); return builder; },
      order: (key: string, options: { ascending: boolean }) => { ordered = { key, ascending: options.ascending }; return builder; },
      limit: (count: number) => { limited = count; return builder; },
      upsert: (value: Row | Row[], options: { onConflict: string }) => { op = 'upsert'; payload = value; conflict = options.onConflict.split(','); return builder; },
      insert: (value: Row | Row[]) => { op = 'insert'; payload = value; return builder; },
      update: (value: Row) => { op = 'update'; payload = value; return builder; },
      maybeSingle: async () => { const result = run(); return { data: (result.data as Row[])[0] ?? null, error: null }; },
      single: async () => { const result = run(); const row = (result.data as Row[])[0]; return row ? { data: row, error: null } : { data: null, error: { message: 'none' } }; },
      then: (resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) => Promise.resolve().then(run).then(resolve, reject),
    };
    return builder;
  }
  const client = {
    from: (table: string) => query(table),
    rpc: async (name: string, args: Row) => {
      calls.push({ table: `rpc:${name}`, op: 'rpc', value: args });
      const answer = rpcs[name];
      if (!answer) return { data: null, error: { message: `no rpc ${name}` } };
      try { return { data: await answer(args), error: null }; } catch (error) { return { data: null, error: { message: String(error) } }; }
    },
  };
  return { db: client as unknown as SupabaseClient, tables, calls };
}
