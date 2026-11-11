import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { anthropicCostByWorkspace, compareBill, compareFleetBill, companiesFrom, configureScopeProblems, contactProblems, exportInvoiceFile, fleetOrganizationCap, keyMatchesHint, monthBounds, optionValue, partyProblems, safeInvoiceFilePart } from './lib/aiBilling.mjs';

const cli = vi.hoisted(() => ({
  runSql: vi.fn(), mkdirSync: vi.fn(), writeFileSync: vi.fn(),
  registry: { companies: { synthetic: { slug: 'synthetic', ref: 'fake-synthetic-1' } } },
}));
vi.mock('./lib/supabase.mjs', () => ({ runSql: cli.runSql }));
vi.mock('./lib/registry.mjs', () => ({ readRegistry: vi.fn(async () => cli.registry) }));
vi.mock('./lib/project.mjs', () => ({ readCompanySecrets: () => ({}) }));
vi.mock('./lib/apply.mjs', () => ({ readOnly: (run) => run }));
vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    mkdirSync: cli.mkdirSync,
    writeFileSync: cli.writeFileSync,
    existsSync: (path) => String(path).replaceAll('\\', '/').endsWith('/fleet/companies.json') ? true : actual.existsSync(path),
    readFileSync: (path, ...args) => String(path).replaceAll('\\', '/').endsWith('/fleet/companies.json') ? JSON.stringify(cli.registry) : actual.readFileSync(path, ...args),
  };
});

function useCompanies(...companies) {
  cli.registry = { companies: Object.fromEntries(companies.map((company) => [company.slug, company])) };
}

const originalArgv = process.argv;
const originalExitCode = process.exitCode;
beforeEach(() => {
  vi.clearAllMocks();
  cli.runSql.mockReset();
  cli.mkdirSync.mockReset();
  cli.writeFileSync.mockReset();
  process.exitCode = undefined;
  useCompanies({ slug: 'synthetic', ref: 'fake-synthetic-1' });
});
afterEach(() => {
  process.argv = originalArgv;
  process.exitCode = originalExitCode;
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

async function runCli(script, args, answerSql) {
  cli.runSql.mockImplementation((ref, sql) => answerSql(sql, ref));
  const logs = [];
  const errors = [];
  vi.spyOn(console, 'log').mockImplementation((line = '') => { logs.push(String(line)); });
  vi.spyOn(console, 'error').mockImplementation((...parts) => { errors.push(parts.map(String).join(' ')); });
  let exitCode = 0;
  vi.spyOn(process, 'exit').mockImplementation((code) => { exitCode = Number(code ?? 0); return undefined; });
  process.argv = [process.execPath, `scripts/fleet/${script}.mjs`, ...args];
  vi.resetModules();
  if (script === 'ai-billing') await import('./ai-billing.mjs');
  else await import('./ai-statements.mjs');
  return { exitCode, processExitCode: process.exitCode, output: [...logs, ...errors].join('\n') };
}

describe('the fleet\'s AI billing pieces', () => {
  it('dry-runs the organization-cap resume without touching a company database', async () => {
    const result = await runCli('ai-billing', ['resume-spend-cap', '--all'], async (sql) => { throw new Error(`Unexpected synthetic SQL: ${sql}`); });
    expect(result.exitCode).toBe(0);
    expect(result.output).toContain('synthetic: dry run');
    expect(result.output).toContain('raise the cap in the Console');
    expect(result.output).toContain('--yes');
    expect(cli.runSql).not.toHaveBeenCalled();
  });

  it('resumes the capped features only after explicit confirmation and scope selection', async () => {
    const result = await runCli('ai-billing', ['resume-spend-cap', '--slug', 'synthetic', '--yes'], async (sql) => {
      expect(sql).toBe('SELECT public.app_ai_spend_cap_resume() AS n');
      return [{ n: 3 }];
    });
    expect(result.exitCode).toBe(0);
    expect(result.output).toContain('synthetic: 3 spend-cap pauses can probe now');
    expect(cli.runSql).toHaveBeenCalledOnce();
  });

  it.each([
    ['without a scope', ['resume-spend-cap']],
    ['with both scopes', ['resume-spend-cap', '--slug', 'synthetic', '--all']],
  ])('refuses an ambiguous organization-cap resume %s', async (_case, args) => {
    const result = await runCli('ai-billing', args, async (sql) => { throw new Error(`Unexpected synthetic SQL: ${sql}`); });
    expect(result.exitCode).toBe(2);
    expect(result.output).toContain('Pass exactly one of --slug or --all');
    expect(cli.runSql).not.toHaveBeenCalled();
  });

  it('never send one company\'s plan, buyer, prefix or staff to every company', () => {
    expect(configureScopeProblems({ plan_key: 'growth' }, undefined)).toEqual(['plan_key belongs to one company: pass --slug']);
    expect(configureScopeProblems({ buyer: { name: 'A' } }, undefined)).toEqual(['buyer belongs to one company: pass --slug']);
    expect(configureScopeProblems({ invoice_prefix: 'WD-X' }, undefined)).toEqual(['invoice_prefix belongs to one company: pass --slug']);
    expect(configureScopeProblems({ plan_key: 'growth', buyer: { name: 'A' } }, 'test')).toEqual([]);
    expect(configureScopeProblems({ margin_pct: 30, issuer: { name: 'Wassel' } }, undefined)).toEqual([]);
  });

  it('refuse invoice details that would print blank or incomplete', () => {
    const wassel = { name_en: 'Wassel', name_ar: 'وصل', vat_number: '300000000000003', address: 'Riyadh', iban: 'SA00 0000' };
    expect(partyProblems('issuer', wassel)).toEqual([]);
    expect(partyProblems('buyer', { name: 'Test Developer' })).toEqual([]);
    expect(partyProblems('buyer', { legal_name: 'Test Developer' }).join(' ')).toMatch(/unknown field "legal_name".*a name is needed/);
    expect(partyProblems('issuer', { name: 'Wassel' }).join(' ')).toMatch(/vat_number.*address.*iban/);
    expect(partyProblems('buyer', [])).toEqual(['buyer: the file is not a JSON object']);
  });

  it('name a present invoice field of the wrong type without also calling it missing', () => {
    expect(partyProblems('buyer', { name: 5 })).toEqual(['buyer: name must be text in quotes']);
    expect(partyProblems('buyer', { name: null, phone: { number: '123' } })).toEqual([
      'buyer: name must be text in quotes', 'buyer: phone must be text in quotes',
    ]);
    expect(partyProblems('issuer', { name: 'Wassel', vat_number: 300, address: ['Riyadh'], iban: null })).toEqual([
      'issuer: vat_number must be text in quotes', 'issuer: address must be text in quotes', 'issuer: iban must be text in quotes',
    ]);
    expect(partyProblems('buyer', { name: '', phone: 123 })).toEqual([
      'buyer: phone must be text in quotes', 'buyer: a name is needed (name, name_ar or name_en)',
    ]);
  });

  it('read a month as Riyadh\'s, the way the companies count it', () => {
    expect(monthBounds('2026-11')).toEqual({ month: '2026-11-01', start: '2026-10-31T21:00:00.000Z', end: '2026-11-30T21:00:00.000Z' });
    expect(() => monthBounds('2026-13')).toThrow(/YYYY-MM/);
  });

  it('checks the fleet bill against the sum of synthetic company ledgers', () => {
    const ledgers = [
      { by_supplier: [{ provider: 'anthropic', cost_usd: 40 }, { provider: 'fal', cost_usd: 5 }] },
      { by_supplier: [{ provider: 'anthropic', cost_usd: 60 }] },
    ];
    expect(compareFleetBill(ledgers, 101.5)).toMatchObject({ checked: true, ledgerUsd: 100, matches: true });
    expect(compareFleetBill(ledgers, 110)).toMatchObject({ checked: true, ledgerUsd: 100, matches: false });
  });

  it('warns at 80% of the organization cap and exits at 95%', () => {
    expect(fleetOrganizationCap(799.99, 1000)).toMatchObject({ warn: false, trouble: false });
    expect(fleetOrganizationCap(800, 1000)).toMatchObject({ warn: true, trouble: false });
    expect(fleetOrganizationCap(950, 1000)).toMatchObject({ warn: true, trouble: true });
  });

  it('call a bill a match within 2% or half a dollar, and say when it could not check', () => {
    expect(compareBill(100, 101.5)).toMatchObject({ checked: true, matches: true });
    expect(compareBill(100, 110)).toMatchObject({ checked: true, matches: false, diffUsd: 10 });
    expect(compareBill(0.2, 0.6)).toMatchObject({ matches: true });
    expect(compareBill(10, null)).toEqual({ checked: false });
  });

  it('adds up the documented cost-report shape in dollars, including the default workspace', async () => {
    const pages = [
      {
        data: [{
          ending_at: '2025-08-02T00:00:00Z',
          results: [{
            amount: '123.78912', context_window: '0-200k', cost_type: 'tokens', currency: 'USD',
            description: 'Claude Opus 5.5 Usage - Input Tokens', inference_geo: 'global', model: 'claude-opus-5-5',
            service_tier: 'standard', speed: 'standard', token_type: 'cache_creation.ephemeral_1h_input_tokens',
            workspace_id: 'wrkspc_01JwQvzr7rXLA5AGx3HKfFUJ',
          }],
          starting_at: '2025-08-01T00:00:00Z',
        }],
        has_more: true,
        next_page: 'page_MjAyNS0wNS0xNFQwMDowMDowMFo=',
      },
      { data: [{ results: [
        { workspace_id: 'wrkspc_01JwQvzr7rXLA5AGx3HKfFUJ', amount: '49.5' },
        { workspace_id: null, amount: '100' },
      ] }], has_more: false },
    ];
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify(pages.shift())));
    const totals = await anthropicCostByWorkspace('admin-key', '2026-10-31T21:00:00.000Z', '2026-11-30T21:00:00.000Z', fetchImpl);
    expect(totals.get('wrkspc_01JwQvzr7rXLA5AGx3HKfFUJ')).toBeCloseTo(1.7328912);
    expect(totals.get('default')).toBeCloseTo(1);
    expect(String(fetchImpl.mock.calls[0][0])).toContain('group_by%5B%5D=workspace_id');
    expect(String(fetchImpl.mock.calls[1][0])).toContain('page=page_MjAyNS0wNS0xNFQwMDowMDowMFo%3D');
    expect(fetchImpl.mock.calls[0][1].headers['anthropic-version']).toBe('2026-10-21');
  });

  it('match a stored key to the console\'s hint without seeing the key', () => {
    expect(keyMatchesHint('sk-ant-api03-R2D2xxxxxxxxxxxxigAA', 'sk-ant-api03-R2D...igAA')).toBe(true);
    expect(keyMatchesHint('sk-ant-api03-OTHERxxxxxxxxxxxzzzz', 'sk-ant-api03-R2D...igAA')).toBe(false);
    expect(keyMatchesHint(undefined, 'sk-ant-api03-R2D...igAA')).toBe(false);
  });

  it('refuse missing option values and contacts that cannot be used, but allow explicit removal', () => {
    expect(optionValue(['configure', '--support-email', 'support@example.test'], 'support-email')).toBe('support@example.test');
    expect(optionValue(['configure', '--support-email', ''], 'support-email')).toBe('');
    expect(optionValue(['configure'], 'support-email')).toBeUndefined();
    expect(() => optionValue(['configure', '--support-email'], 'support-email')).toThrow(/needs a value/);
    expect(() => optionValue(['configure', '--support-email', '--support-phone', '+9661'], 'support-email')).toThrow(/needs a value/);
    expect(contactProblems({ email: 'not-an-email', phone: 'not-a-phone' })).toHaveLength(2);
    for (const email of ['@', '@example.test', 'local@', 'local@@example.test', 'local@example@test', 'local part@example.test', 'local@example test']) {
      expect(contactProblems({ email })).toHaveLength(1);
    }
    const emailWhitespaceCodePoints = [9, 10, 11, 12, 13, 32, 160, 5760, 8192, 8193, 8194, 8195, 8196, 8197, 8198, 8199, 8200, 8201, 8202, 8232, 8233, 8239, 8287, 12288, 65279];
    for (const codePoint of emailWhitespaceCodePoints) {
      const whitespace = String.fromCodePoint(codePoint);
      expect(contactProblems({ email: `local${whitespace}part@example.test` })).toHaveLength(1);
      expect(contactProblems({ email: `local@example${whitespace}test` })).toHaveLength(1);
      expect(contactProblems({ email: `${whitespace}support+ai@localhost${whitespace}` })).toEqual([]);
    }
    expect(contactProblems({ email: ' support+ai@localhost ', phone: '+966 11 000 0000' })).toEqual([]);
    expect(contactProblems({ email: 5, phone: { number: '+966110000000' } })).toHaveLength(2);
    expect(contactProblems({ email: ['support@example.test'], phone: 966110000000 })).toHaveLength(2);
    expect(contactProblems({ email: 'support@example.test', phone: '+966 11 000 0000' })).toEqual([]);
    expect(contactProblems({ email: '', phone: '' })).toEqual([]);
    expect(contactProblems({ email: null, phone: null })).toEqual([]);
  });

  it('select all companies only when company selectors are intentionally absent', () => {
    useCompanies({ slug: 'test', ref: 'fake-test-1' }, { slug: 'mena', ref: 'fake-mena-1' });
    expect(companiesFrom(['reprice']).map((company) => company.slug)).toEqual(['test', 'mena']);
    expect(companiesFrom(['reprice', '--slug', 'test']).map((company) => company.slug)).toEqual(['test']);
    expect(companiesFrom(['reprice', '--ref', 'fake-mena-1']).map((company) => company.slug)).toEqual(['mena']);
  });

  it.each([
    [['reprice', '--slug']],
    [['reprice', '--ref']],
    [['plan', '--slug']],
    [['reprice', '--slug', '--ref']],
    [['reprice', '--ref', '--slug', 'test']],
    [['plan', '--slug', '']],
    [['reprice', '--slug', '   ']],
    [['reprice', '--ref', '\t']],
  ])('refuse a missing, next-flag or blank company selector: %j', (args) => {
    useCompanies({ slug: 'test', ref: 'fake-test-1' }, { slug: 'mena', ref: 'fake-mena-1' });
    expect(() => companiesFrom(args)).toThrow(/needs a (?:non-blank )?value/);
  });

  it('share one neutral file export and mark a new export pending', async () => {
    const runSql = vi.fn()
      .mockResolvedValueOnce([{ e: { schema: 'wassel.ai_invoice.v1', invoice_number: 'WD-TEST-202611' } }])
      .mockResolvedValueOnce([{ connector_status: 'not_connected', connector_url: null }])
      .mockResolvedValueOnce([]);
    const fileSystem = { mkdirSync: vi.fn(), writeFileSync: vi.fn() };
    const result = await exportInvoiceFile({ slug: 'test', invoiceId: 'inv-1', invoiceNumber: 'WD-TEST-202611', runSql, fileSystem });
    expect(result).toMatchObject({ linked: false });
    expect(result.path).toContain('test-WD-TEST-202611.json');
    expect(fileSystem.writeFileSync).toHaveBeenCalledWith(result.path, `${JSON.stringify({ schema: 'wassel.ai_invoice.v1', invoice_number: 'WD-TEST-202611' }, null, 2)}\n`);
    expect(runSql.mock.calls[2][0]).toContain("'file', 'pending'");
  });

  it('never downgrade a linked tax invoice when its JSON is exported again', async () => {
    const runSql = vi.fn()
      .mockResolvedValueOnce([{ e: { schema: 'wassel.ai_invoice.v1' } }])
      .mockResolvedValueOnce([{ connector_status: 'sent', connector_url: 'https://invoices.example.test/tax-1' }]);
    const fileSystem = { mkdirSync: vi.fn(), writeFileSync: vi.fn() };
    const result = await exportInvoiceFile({ slug: 'test', invoiceId: 'inv-1', invoiceNumber: 'WD-TEST-202611', runSql, fileSystem });
    expect(result.linked).toBe(true);
    expect(fileSystem.writeFileSync).toHaveBeenCalledOnce();
    expect(runSql).toHaveBeenCalledTimes(2);
  });

  it('leave an issued invoice untouched and make a failed local export recoverable', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const runSql = vi.fn().mockResolvedValueOnce([{ e: { schema: 'wassel.ai_invoice.v1' } }]);
    const fileSystem = { mkdirSync: vi.fn(), writeFileSync: vi.fn(() => { throw new Error('disk full'); }) };
    await expect(exportInvoiceFile({ slug: 'test', invoiceId: 'inv-1', invoiceNumber: 'WD-TEST-202611', runSql, fileSystem })).rejects.toThrow(/WD-TEST-202611.*Retry with:.*export --slug test --invoice WD-TEST-202611.*disk full/s);
    expect(runSql).toHaveBeenCalledTimes(1);
  });

  it('keep export basenames under the invoice directory without changing invoice identity', async () => {
    expect(safeInvoiceFilePart('../../outside', 'Invoice number')).toBe('outside');
    expect(safeInvoiceFilePart('WD TEST/2026..R1', 'Invoice number')).toBe('WD-TEST-2026..R1');
    expect(() => safeInvoiceFilePart('../', 'Invoice number')).toThrow(/safe filename/);
    const runSql = vi.fn()
      .mockResolvedValueOnce([{ e: { schema: 'wassel.ai_invoice.v1', invoice_number: '../../WD-TEST-202611-R1' } }])
      .mockResolvedValueOnce([{ connector_status: 'not_connected', connector_url: null }])
      .mockResolvedValueOnce([]);
    const fileSystem = { mkdirSync: vi.fn(), writeFileSync: vi.fn() };
    const result = await exportInvoiceFile({ slug: '../synthetic', invoiceId: 'inv-r1', invoiceNumber: '../../WD-TEST-202611-R1', runSql, fileSystem });
    expect(result.path).toMatch(/^\.fleet[\\/]invoices[\\/]synthetic-WD-TEST-202611-R1\.json$/);
    expect(fileSystem.writeFileSync.mock.calls[0][1]).toContain('"invoice_number": "../../WD-TEST-202611-R1"');
    expect(runSql.mock.calls[2][0]).toContain("'inv-r1'");
  });

  it('make a database pending-save failure actionable and retryable', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const runSql = vi.fn()
      .mockResolvedValueOnce([{ e: { schema: 'wassel.ai_invoice.v1', invoice_number: 'WD-TEST-202611-R1' } }])
      .mockResolvedValueOnce([{ connector_status: 'not_connected', connector_url: null }])
      .mockRejectedValueOnce(new Error('database unavailable'));
    const fileSystem = { mkdirSync: vi.fn(), writeFileSync: vi.fn() };
    await expect(exportInvoiceFile({ slug: 'test', invoiceId: 'inv-r1', invoiceNumber: 'WD-TEST-202611-R1', runSql, fileSystem }))
      .rejects.toThrow(/WD-TEST-202611-R1.*export status could not be saved.*Retry with:.*WD-TEST-202611-R1.*database unavailable/s);
    expect(fileSystem.writeFileSync).toHaveBeenCalledOnce();
    expect(runSql).toHaveBeenCalledTimes(3);
  });

  it.each([
    ['export', ['export', '--slug', 'synthetic', '--invoice', 'WD-SYN-202610-R1']],
    ['reissue', ['reissue', '--slug', 'synthetic', '--month', '2026-10', '--connector', 'file']],
    ['void --reissue', ['void', '--slug', 'synthetic', '--invoice', 'WD-SYN-202610', '--reason', 'synthetic correction', '--reissue', '--connector', 'file']],
  ])('route %s through the shared file export', async (_command, args) => {
    const answerSql = async (sql) => {
      if (sql.includes('FROM public.app_ai_invoices WHERE number')) return [{ id: 'inv-old', status: 'issued', total_sar: 57.5, month: '2026-10-01', connector_status: 'not_connected', connector_url: null }];
      if (sql.includes('app_ai_invoice_void')) return [];
      if (sql.includes('app_ai_invoice_reissue')) return [{ i: { invoice_id: 'inv-r1', invoice_number: 'WD-SYN-202610-R1' } }];
      if (sql.includes('app_ai_invoice_export')) return [{ e: { schema: 'wassel.ai_invoice.v1', invoice_number: 'WD-SYN-202610-R1' } }];
      if (sql.includes('SELECT connector_status, connector_url')) return [{ connector_status: 'not_connected', connector_url: null }];
      if (sql.includes('app_ai_invoice_connector_set')) return [];
      throw new Error(`Unexpected synthetic SQL: ${sql}`);
    };
    const result = await runCli('ai-billing', args, answerSql);
    expect(result.exitCode).toBe(0);
    expect(result.processExitCode).not.toBe(1);
    expect(cli.writeFileSync).toHaveBeenCalledOnce();
    expect(String(cli.writeFileSync.mock.calls[0][0])).toContain('synthetic-WD-SYN-202610-R1.json');
    expect(cli.runSql.mock.calls.some(([, sql]) => sql.includes("'file', 'pending'"))).toBe(true);
  });

  it('reports a committed void and reissue when the replacement JSON write fails', async () => {
    cli.writeFileSync.mockImplementation(() => { throw new Error('synthetic disk full'); });
    const result = await runCli('ai-billing', ['void', '--slug', 'synthetic', '--invoice', 'WD-SYN-202610', '--reason', 'synthetic correction', '--reissue', '--connector', 'file'], async (sql) => {
      if (sql.includes('FROM public.app_ai_invoices WHERE number')) return [{ id: 'inv-old', status: 'issued', total_sar: 57.5, month: '2026-10-01', connector_status: 'not_connected', connector_url: null }];
      if (sql.includes('app_ai_invoice_void')) return [];
      if (sql.includes('app_ai_invoice_reissue')) return [{ i: { invoice_id: 'inv-r1', invoice_number: 'WD-SYN-202610-R1' } }];
      if (sql.includes('app_ai_invoice_export')) return [{ e: { schema: 'wassel.ai_invoice.v1', invoice_number: 'WD-SYN-202610-R1' } }];
      throw new Error(`Unexpected synthetic SQL: ${sql}`);
    });
    expect(result.processExitCode).toBe(1);
    expect(result.output).toMatch(/WD-SYN-202610 was voided and replacement WD-SYN-202610-R1 was issued.*committed and were not rolled back.*synthetic disk full/s);
    expect(result.output).toContain('Retry with: node scripts/fleet/ai-billing.mjs export --slug synthetic --invoice WD-SYN-202610-R1');
    expect(cli.runSql.mock.calls.some(([, sql]) => sql.includes('app_ai_invoice_void'))).toBe(true);
    expect(cli.runSql.mock.calls.some(([, sql]) => sql.includes('app_ai_invoice_reissue'))).toBe(true);
  });

  it('reports a committed reissue when saving the replacement connector fails', async () => {
    const result = await runCli('ai-billing', ['reissue', '--slug', 'synthetic', '--month', '2026-10', '--connector', 'file'], async (sql) => {
      if (sql.includes('app_ai_invoice_reissue')) return [{ i: { invoice_id: 'inv-r1', invoice_number: 'WD-SYN-202610-R1' } }];
      if (sql.includes('app_ai_invoice_export')) return [{ e: { schema: 'wassel.ai_invoice.v1', invoice_number: 'WD-SYN-202610-R1' } }];
      if (sql.includes('SELECT connector_status, connector_url')) return [{ connector_status: 'not_connected', connector_url: null }];
      if (sql.includes('app_ai_invoice_connector_set')) throw new Error('synthetic connector save unavailable');
      throw new Error(`Unexpected synthetic SQL: ${sql}`);
    });
    expect(result.processExitCode).toBe(1);
    expect(cli.writeFileSync).toHaveBeenCalledOnce();
    expect(result.output).toMatch(/replacement invoice WD-SYN-202610-R1 was issued; issuance is committed and was not rolled back.*export status could not be saved.*synthetic connector save unavailable/s);
    expect(result.output).toContain('Retry with: node scripts/fleet/ai-billing.mjs export --slug synthetic --invoice WD-SYN-202610-R1');
  });

  it('prints the fleet bill difference and closes with an audited acceptance only when requested', async () => {
    vi.stubEnv('ANTHROPIC_ADMIN_KEY', 'synthetic-admin');
    useCompanies(
      { slug: 'synthetic', ref: 'fake-synthetic-1' },
      { slug: 'second', ref: 'fake-second-1' },
    );
    const statement = (anthropicUsd) => ({
      closed_at: null, used_sar: 100, allowance_sar: 300, over_sar: 0, prepaid_sar: 0, extra_sar: 0,
      vat_sar: 0, total_sar: 0, absorbed_sar: 0, approved_ceiling_sar: 300, cost_usd: anthropicUsd, wassel_cost_usd: 0,
      priced_late_cost_usd: 0, calls: { billable: 2, failed: 1, unknown: 0, free: 0, refused: 0 },
      by_feature: [], by_supplier: [{ provider: 'anthropic', cost_usd: anthropicUsd }], unclassified: 0,
    });
    const answerSql = async (sql, ref) => {
      if (sql.includes('to_regprocedure')) return [{ ok: true }];
      if (sql.includes('app_ai_month_summary')) return [{ s: statement(ref === 'fake-synthetic-1' ? 40 : 60) }];
      if (sql.includes('app_ai_fleet_position')) return [{ p: { invoice_details: { issuer: true, buyer: true } } }];
      if (sql.includes('app_ai_bill_difference_accept')) return [{ a: { month: '2026-10-01' } }];
      if (sql.includes('app_ai_month_close')) return [{ c: { total_sar: 0 } }];
      throw new Error(`Unexpected synthetic SQL: ${sql}`);
    };
    const originalFetch = globalThis.fetch;
    globalThis.fetch = vi.fn(async (url) => {
      const path = new URL(url).pathname;
      if (path === '/v1/organizations/workspaces') return Response.json({ data: [{ id: 'wrkspc_fleet', name: 'wassel-fleet' }], has_more: false });
      if (path === '/v1/organizations/cost_report') return Response.json({
        data: [{ results: [{ amount: '11000', workspace_id: 'wrkspc_fleet' }] }], has_more: false,
      });
      throw new Error(`Unexpected synthetic fetch: ${url}`);
    });
    try {
      const blocked = await runCli('ai-statements', ['--month', '2026-10', '--slug', 'synthetic'], answerSql);
      expect(blocked.exitCode).toBe(1);
      expect(blocked.output).toContain('synthetic: Anthropic ledger $40.00');
      expect(blocked.output).toContain('second: Anthropic ledger $60.00');
      expect(blocked.output).toContain('Fleet Anthropic ledger total: $100.00; Anthropic wassel-fleet bill: $110.00');
      expect(blocked.output).toContain('bill higher than ledgers by $10.00: likely use outside the ledger, e.g. a worker or a test');
      expect(blocked.output).toContain('--accept-bill-difference "<reason>"');
      expect(blocked.output).toContain('calls 2 charged / 1 failed / 0 unknown / 0 priced late / 0 Wassel / 0 refused');
      expect(blocked.output).not.toContain('{"billable":2');
      expect(cli.runSql.mock.calls.some(([, sql]) => sql.includes('app_ai_month_close'))).toBe(false);

      cli.runSql.mockClear();
      const reason = "synthetic worker use; Wassel's test";
      const accepted = await runCli('ai-statements', ['--month', '2026-10', '--slug', 'synthetic', '--close', '--accept-bill-difference', reason], answerSql);
      expect(accepted.exitCode).toBe(0);
      const acceptCall = cli.runSql.mock.calls.find(([, sql]) => sql.includes('app_ai_bill_difference_accept'));
      const closeCall = cli.runSql.mock.calls.find(([, sql]) => sql.includes('app_ai_month_close'));
      expect(acceptCall).toBeDefined();
      expect(closeCall?.[1]).toBe("SELECT public.app_ai_month_close('2026-10-01'::date, false) AS c");
      const evidenceText = acceptCall[1].match(/, '(\{.*\})'::jsonb/)?.[1];
      expect(JSON.parse(evidenceText.replaceAll("''", "'"))).toMatchObject({
        reason, ledger_usd: 100, bill_usd: 110, difference_usd: 10, tolerance_usd: 2.2, created_by: 'ai-statements.mjs',
      });
      expect(cli.runSql.mock.calls.indexOf(acceptCall)).toBeLessThan(cli.runSql.mock.calls.indexOf(closeCall));
      expect(accepted.output).toContain('app_ai_bill_difference_overrides');
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('route month close with --connector file through the same reissued-invoice export', async () => {
    vi.stubEnv('ANTHROPIC_ADMIN_KEY', '');
    const statement = {
      closed_at: null, used_sar: 450, allowance_sar: 300, over_sar: 150, prepaid_sar: 0, extra_sar: 150,
      vat_sar: 22.5, total_sar: 172.5, absorbed_sar: 0, approved_ceiling_sar: 600, cost_usd: 90, wassel_cost_usd: 0,
      priced_late_cost_usd: 0, calls: { billable: 1, failed: 0, unknown: 0, free: 0, refused: 0 }, by_feature: [], by_supplier: [], unclassified: 0,
    };
    const answerSql = async (sql) => {
      if (sql.includes('to_regprocedure')) return [{ ok: true }];
      if (sql.includes('app_ai_month_summary')) return [{ s: statement }];
      if (sql.includes('app_ai_fleet_position')) return [{ p: { invoice_details: { issuer: true, buyer: true }, provider_workspace_id: 'workspace-synthetic' } }];
      if (sql.includes('app_ai_month_close')) return [{ c: { invoice_id: 'inv-r1', invoice_number: 'WD-SYN-202610-R1', total_sar: 172.5 } }];
      if (sql.includes('app_ai_invoice_export')) return [{ e: { schema: 'wassel.ai_invoice.v1', invoice_number: 'WD-SYN-202610-R1' } }];
      if (sql.includes('SELECT connector_status, connector_url')) return [{ connector_status: 'not_connected', connector_url: null }];
      if (sql.includes('app_ai_invoice_connector_set')) return [];
      throw new Error(`Unexpected synthetic SQL: ${sql}`);
    };
    const result = await runCli('ai-statements', ['--month', '2026-10', '--slug', 'synthetic', '--close', '--accept-unchecked', '--connector', 'file'], answerSql);
    expect(result.exitCode).toBe(0);
    expect(cli.writeFileSync).toHaveBeenCalledOnce();
    expect(String(cli.writeFileSync.mock.calls[0][0])).toContain('synthetic-WD-SYN-202610-R1.json');
    expect(cli.runSql.mock.calls.some(([, sql]) => sql.includes("'file', 'pending'"))).toBe(true);
  });

  it('refuse a credit-note URL without its reference before calling the setter', async () => {
    const result = await runCli('ai-billing', ['void', '--slug', 'synthetic', '--invoice', 'WD-SYN-202610', '--reason', 'synthetic correction', '--credit-note-url', 'https://invoices.example.test/cn-1'], async (sql) => {
      if (sql.includes('FROM public.app_ai_invoices WHERE number')) return [{ id: 'inv-old', status: 'issued', total_sar: 57.5, month: '2026-10-01', connector_status: 'sent', connector_url: 'https://invoices.example.test/tax-1' }];
      throw new Error(`Unexpected synthetic SQL: ${sql}`);
    });
    expect(result.exitCode).toBe(2);
    expect(result.output).toContain('--credit-note-url needs --credit-note');
    expect(cli.runSql).not.toHaveBeenCalled();
  });

  it.each([
    ['paid', ['paid', '--slug', 'test', '--invoice', 'WD-TEST-202610', '--ref', 'BANK-TEST'], 'app_ai_invoice_mark_paid', 'BANK-TEST'],
    ['tax-invoice', ['tax-invoice', '--slug', 'test', '--invoice', 'WD-TEST-202610', '--url', 'https://invoices.example.test/tax-1', '--ref', 'TAX-TEST'], 'app_ai_invoice_connector_set', 'TAX-TEST'],
    ['credit-note', ['credit-note', '--slug', 'test', '--invoice', 'WD-TEST-202610', '--ref', 'CN-TEST', '--url', 'https://invoices.example.test/cn-1'], 'app_ai_invoice_credit_note_set', 'CN-TEST'],
  ])('keep the %s evidence reference out of project selection', async (command, args, operation, reference) => {
    useCompanies({ slug: 'test', ref: 'fake-test-1' }, { slug: 'mena', ref: 'fake-mena-1' });
    const result = await runCli('ai-billing', args, async (sql) => {
      if (sql.includes('FROM public.app_ai_invoices WHERE number')) return [{ id: 'inv-test', status: command === 'credit-note' ? 'void' : 'issued', total_sar: 57.5, month: '2026-10-01', connector_status: 'sent', connector_url: 'https://invoices.example.test/tax-1' }];
      if (sql.includes(operation)) return [];
      throw new Error(`Unexpected synthetic SQL: ${sql}`);
    });
    expect(result.exitCode).toBe(0);
    expect(result.processExitCode).not.toBe(1);
    expect(cli.runSql).toHaveBeenCalledTimes(2);
    expect(cli.runSql.mock.calls.every(([ref]) => ref === 'fake-test-1')).toBe(true);
    expect(cli.runSql.mock.calls.some(([, sql]) => sql.includes(`'${reference}'`))).toBe(true);
    expect(result.output).toContain('test:');
    expect(result.output).not.toContain('mena:');
    if (command === 'credit-note') {
      expect(result.output).toContain('credit note CN-TEST recorded; no void, reissue or export was performed');
      expect(result.output).toContain('node scripts/fleet/ai-billing.mjs reissue --slug test --month 2026-10');
    }
  });

  it.each([
    ['paid', ['paid', '--slug', ' ', '--invoice', 'WD-TEST-202610', '--ref', 'BANK-TEST']],
    ['credit-note', ['credit-note', '--slug', '--ref', 'CN-TEST', '--invoice', 'WD-TEST-202610']],
  ])('refuse a malformed %s company selector before SQL', async (_command, args) => {
    useCompanies({ slug: 'test', ref: 'fake-test-1' }, { slug: 'mena', ref: 'fake-mena-1' });
    const result = await runCli('ai-billing', args, async (sql) => { throw new Error(`Unexpected synthetic SQL: ${sql}`); });
    expect(result.exitCode).toBe(2);
    expect(result.output).toMatch(/needs a (?:non-blank )?value/);
    expect(cli.runSql).not.toHaveBeenCalled();
  });

  it('does not record credit-note evidence when a paid invoice cannot be voided', async () => {
    const result = await runCli('ai-billing', ['void', '--slug', 'synthetic', '--invoice', 'WD-SYN-202610', '--reason', 'synthetic correction', '--credit-note', 'CN-UNRELATED'], async (sql) => {
      if (sql.includes('FROM public.app_ai_invoices WHERE number')) return [{ id: 'inv-paid', status: 'paid', total_sar: 57.5, month: '2026-10-01', connector_status: 'sent', connector_url: 'https://invoices.example.test/tax-1' }];
      throw new Error(`Unexpected synthetic SQL: ${sql}`);
    });
    expect(result.processExitCode).toBe(1);
    expect(result.output).toContain('only an issued, unpaid invoice can be voided');
    expect(cli.runSql).toHaveBeenCalledTimes(1);
    expect(cli.runSql.mock.calls.some(([, sql]) => sql.includes('credit_note_set') || sql.includes('app_ai_invoice_void'))).toBe(false);
  });

  it.each([
    ['a flag used as an option value', ['configure', '--support-email', '--support-phone', '+966110000000'], /needs a value/],
    ['a malformed support contact', ['configure', '--support-email', 'not-an-email'], /containing @/],
    ['a bare @', ['configure', '--support-email', '@'], /local-part@domain/],
    ['a missing local part', ['configure', '--support-email', '@example.test'], /local-part@domain/],
    ['a missing domain', ['configure', '--support-email', 'local@'], /local-part@domain/],
    ['a repeated @', ['configure', '--support-email', 'local@@example.test'], /local-part@domain/],
    ['two addresses', ['configure', '--support-email', 'local@example@test'], /local-part@domain/],
    ['whitespace in the local part', ['configure', '--support-email', 'local part@example.test'], /local-part@domain/],
    ['whitespace in the domain', ['configure', '--support-email', 'local@example test'], /local-part@domain/],
    ['NBSP in the local part', ['configure', '--support-email', 'local part@example.test'], /local-part@domain/],
    ['NNBSP in the domain', ['configure', '--support-email', 'local@example test'], /local-part@domain/],
    ['BOM in the local part', ['configure', '--support-email', 'local﻿part@example.test'], /local-part@domain/],
  ])('refuse %s in the billing CLI', async (_problem, args, message) => {
    const result = await runCli('ai-billing', args, async (sql) => { throw new Error(`Unexpected synthetic SQL: ${sql}`); });
    expect(result.exitCode).toBe(2);
    expect(result.output).toMatch(message);
    expect(cli.runSql).not.toHaveBeenCalled();
  });

  it.each([
    ['a trimmed plus-address without a forced domain suffix', ['configure', '--support-email', ' support+ai@localhost '], '"email":" support+ai@localhost "'],
    ['NBSP, NNBSP and BOM around an address', ['configure', '--support-email', `${String.fromCodePoint(160)}${String.fromCodePoint(8239)}support+ai@localhost${String.fromCodePoint(65279)}`], `"email":"${String.fromCodePoint(160)}${String.fromCodePoint(8239)}support+ai@localhost${String.fromCodePoint(65279)}"`],
    ['a valid phone', ['configure', '--support-phone', '+966 11 000 0000'], '"phone":"+966 11 000 0000"'],
    ['explicit contact removal', ['configure', '--support-email', '', '--support-phone', ''], '"email":null,"phone":null'],
  ])('accept %s in the billing CLI', async (_contact, args, patch) => {
    const result = await runCli('ai-billing', args, async (sql) => [{
      s: { plan_key: 'base', margin_pct: 30, usd_to_sar: 3.75, vat_pct: 15, invoice_prefix: null, invoice_connector: null, ceiling_sar: null },
    }]);
    expect(result.exitCode).toBe(0);
    expect(result.processExitCode).not.toBe(1);
    expect(cli.runSql).toHaveBeenCalledOnce();
    expect(cli.runSql.mock.calls[0][1]).toContain('app_ai_billing_configure');
    expect(cli.runSql.mock.calls[0][1]).toContain(patch);
  });

});
