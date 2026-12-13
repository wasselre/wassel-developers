// A throwaway database on a Postgres running on this computer, with PGlite's two calls (exec, query), for checks that
// need more than one connection (scripts/lib/deal-money-two-connections.mjs). It makes its own empty database
// (wassel_two_connections) on that server each time, and refuses any address that is not this computer.
import pg from 'pg';

pg.types.setTypeParser(20, Number); // count() as a number, as PGlite gives it
const NAME = 'wassel_two_connections';

export class LocalPostgres {
  constructor(url) { this.url = url; this.client = new pg.Client(url); this.ready = this.client.connect(); }
  async exec(sql) { await this.ready; return this.client.query(sql); }
  async query(sql, args = []) { await this.ready; return args.length ? this.client.query(sql, args) : this.client.query(sql); }
  /** Another connection to the same database. */
  another() { return new LocalPostgres(this.url); }
  async close() { await this.ready; await this.client.end(); }
}

export async function emptyLocalPostgres(address) {
  const url = new URL(address);
  if (!['127.0.0.1', 'localhost'].includes(url.hostname)) throw new Error('Only a Postgres on this computer: 127.0.0.1 or localhost.');
  const server = new LocalPostgres(String(url));
  await server.exec(`DROP DATABASE IF EXISTS ${NAME} WITH (FORCE)`);
  // The chain makes these roles itself. A server where they own anything is not a throwaway one: this stops there.
  for (const role of ['anon', 'authenticated', 'service_role']) await server.exec(`DROP ROLE IF EXISTS ${role}`);
  await server.exec(`CREATE DATABASE ${NAME}`);
  await server.close();
  url.pathname = '/' + NAME;
  return new LocalPostgres(String(url));
}
