// A Supabase-shaped service client over a throwaway PGlite database: rpc, and the small part of the table
// reads the assistant uses. Every call is its own transaction as service_role, so two runs can interleave
// as two server requests do. For tests and the local labs only.
const json = (v) => (v && typeof v === 'object' ? JSON.stringify(v) : v);
const IDENT = /^[a-z_][a-z0-9_]*$/;
const ident = (name) => { if (!IDENT.test(name)) throw new Error(`Not a column or table: ${name}`); return name; };

export function pgliteService(db) {
  const run = async (sql, args) => {
    try {
      return { data: await db.transaction(async (tx) => { await tx.exec('SET LOCAL ROLE service_role'); return (await tx.query(sql, args)).rows; }), error: null };
    } catch (e) { return { data: null, error: { message: e.message } }; }
  };
  const table = (name) => {
    const where = []; const order = []; const args = []; let cols = '*'; let max = null; let single = false;
    const add = (col, op, value) => { args.push(value); where.push(`${ident(col)} ${op} $${args.length}`); return api; };
    const api = {
      select(list) { cols = list.split(',').map(ident).join(','); return api; },
      eq: (col, value) => add(col, '=', value),
      gte: (col, value) => add(col, '>=', value),
      not(col, op, value) {
        if (op !== 'in') throw new Error(`Unsupported filter: not.${op}`);
        const list = value.slice(1, -1).split(',').map((v) => { args.push(v); return `$${args.length}`; });
        where.push(`${ident(col)} NOT IN (${list.join(',')})`); return api;
      },
      order(col) { order.push(ident(col)); return api; },
      limit(n) { max = Number(n); return api; },
      maybeSingle() { single = true; return api; },
      // As PostgREST answers: each row as JSON, so a timestamp is text.
      async then(resolve, reject) {
        const sql = `select to_jsonb(x) row from (select ${cols} from public.${ident(name)}${where.length ? ` where ${where.join(' and ')}` : ''}${order.length ? ` order by ${order.join(',')}` : ''}${max === null ? '' : ` limit ${max}`}) x`;
        return run(sql, args).then(({ data, error }) => (error ? { data: null, error } : { data: single ? data[0]?.row ?? null : data.map((r) => r.row), error: null })).then(resolve, reject);
      },
    };
    return api;
  };
  return {
    from: table,
    async rpc(name, params = {}) {
      const keys = Object.keys(params);
      const { data, error } = await run(`select public.${ident(name)}(${keys.map((k, i) => `${ident(k)} => $${i + 1}`).join(',')}) v`, keys.map((k) => json(params[k])));
      return { data: error ? null : data[0]?.v ?? null, error };
    },
  };
}
