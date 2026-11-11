import { describe, expect, it, vi } from 'vitest';
import { runAiReport } from './lib/aiBilling.mjs';

const NOW = new Date('2026-11-04T12:00:00Z');
const cleanPosition = () => ({
  month: '2026-11-01', plan_key: 'base', allowance_sar: 300, ceiling_sar: 300, admin_ceiling_sar: 300,
  used_sar: 120, held_sar: 0, cost_usd: 24, reached_at: null,
  calls: { billable: 10, failed: 0, unknown: 0, free: 0, refused: 0, priced_late: 0 },
  blocked_runner_calls: 0, prepaid_sar: 0, margin_pct: 30, usd_to_sar: 3.75, repair_until: null,
  invoice_details: { issuer: true, buyer: true, prefix: 'WD-SYNTHETIC' },
  provider_limit_usd: 74, provider_workspace_id: 'workspace-synthetic', support_set: true,
  uninvoiced_months: [], paused: [], unknown_prices: [], unclassified: 0, open_holds: 0,
  open_months: [], open_invoices: [], missing_tax_invoices: [], void_without_credit_note: [], last_call_at: null,
});

async function report(args, position, orgCapUsd = 1000, callbacks = {}) {
  const output = [];
  const exitCode = await runAiReport({
    args,
    companies: [{ slug: 'synthetic', ref: 'fake-project-1' }],
    readPosition: async () => position,
    orgCapUsd,
    now: () => NOW,
    log: (line) => output.push(line),
    ...callbacks,
  });
  return { exitCode, output: output.join('\n') };
}

describe('the AI fleet report exit status', () => {
  it.each([['human', []], ['JSON', ['--json']]])('exits 1 for a blocked runner call in %s output', async (_format, args) => {
    const result = await report(args, { ...cleanPosition(), blocked_runner_calls: 1 });
    expect(result.exitCode).toBe(1);
    if (args.includes('--json')) {
      expect(result.output).toContain('blocked_runner_calls');
      expect(JSON.parse(result.output).companies[0].position.blocked_runner_calls).toBe(1);
    } else expect(result.output).toContain('1 blocked runner call this month');
  });

  it.each([['human', []], ['JSON', ['--json']]])('exits 0 with no actionable problem in %s output', async (_format, args) => {
    const result = await report(args, {
      ...cleanPosition(), reached_at: '2026-11-04T10:00:00Z', repair_until: '2026-11-04T14:00:00Z',
      paused: [{ feature: 'translation', reason: 'manual', since: null, retry_at: null, detail: null }],
    });
    expect(result.exitCode).toBe(0);
    if (args.includes('--json')) expect(JSON.parse(result.output).companies[0].position.paused[0].reason).toBe('manual');
    else {
      expect(result.output).toContain("the company's admin chose it");
      expect(result.output).toContain('repair window');
    }
  });

  it('names the standalone legacy credit-note repair and reissue commands', async () => {
    const result = await report([], {
      ...cleanPosition(),
      void_without_credit_note: [{ number: 'WD-SYNTHETIC-202610', month: '2026-10-01' }],
    });
    expect(result.exitCode).toBe(1);
    expect(result.output).toContain('node scripts/fleet/ai-billing.mjs credit-note --slug synthetic --invoice WD-SYNTHETIC-202610 --ref <credit-note-reference> [--url <https-link>]');
    expect(result.output).toContain('node scripts/fleet/ai-billing.mjs reissue --slug synthetic --month 2026-10');
  });

  it('warns and emits an alert action at 80% of the cap without failing, including it in JSON', async () => {
    const onAction = vi.fn();
    const onCap = vi.fn();
    const result = await report(['--json'], { ...cleanPosition(), anthropic_cost_usd: 800 }, 1000, { onAction, onCap });
    expect(result.exitCode).toBe(0);
    const parsed = JSON.parse(result.output);
    expect(parsed.fleet.anthropic_cap).toMatchObject({ spendUsd: 800, capUsd: 1000, percent: 80, warn: true, trouble: false, month: '2026-11-01' });
    expect(parsed.fleet.actions).toHaveLength(1);
    expect(onAction).toHaveBeenCalledWith(expect.objectContaining({
      id: 'anthropic-organization-cap:80', step: 'raise the organization limit or tier in the Anthropic Console, or pause AI work',
    }));
    expect(onCap).toHaveBeenCalledWith(parsed.fleet.anthropic_cap);
  });

  it('fails with a separate 95% alert identity at the fleet organization cap', async () => {
    const result = await report(['--json'], { ...cleanPosition(), anthropic_cost_usd: 950 });
    expect(result.exitCode).toBe(1);
    const parsed = JSON.parse(result.output);
    expect(parsed.fleet.anthropic_cap).toMatchObject({ percent: 95, warn: true, trouble: true });
    expect(parsed.fleet.actions.map((item) => item.id)).toEqual(['anthropic-organization-cap:95']);
  });

  it('has no per-company workspace or spend-limit warning', async () => {
    const result = await report([], {
      ...cleanPosition(), provider_workspace_id: null, provider_limit_usd: null,
    });
    expect(result.exitCode).toBe(0);
    expect(result.output).not.toContain('workspace not recorded');
    expect(result.output).not.toContain('spend limit');
  });

  it.each([['human', []], ['JSON', ['--json']]])('merges cap pauses separately from the 95% threshold in %s output', async (_format, args) => {
    const detail = '{"type":"error","error":{"type":"rate_limit_error","details":{"error_code":"enforced_spend_limit_reached"}}}';
    const result = await report(args, {
      ...cleanPosition(), anthropic_cost_usd: 1000,
      paused: [
        { feature: 'translation', reason: 'quota', since: null, retry_at: '2026-12-01T00:00:00Z', detail },
        { feature: 'document_reader', reason: 'quota', since: null, retry_at: '2026-12-01T00:00:00Z', detail },
        { feature: 'studio_writer', reason: 'manual', since: null, retry_at: null, detail: null },
      ],
    });
    expect(result.exitCode).toBe(1);
    if (args.includes('--json')) {
      const parsed = JSON.parse(result.output);
      expect(parsed.companies[0].spend_cap).toBe(true);
      expect(parsed.fleet.actions.map((item) => item.id)).toEqual(['anthropic-organization-cap:paused', 'anthropic-organization-cap:95']);
      expect(result.output).not.toContain('ANTHROPIC ORGANIZATION SPEND CAP REACHED');
      return;
    }
    expect(result.output.match(/AI paused by the Anthropic organization spend cap/g)).toHaveLength(1);
    expect(result.output).toContain('AI paused by the Anthropic organization spend cap until 2026-12-01 (2 features)');
    expect(result.output.match(/ANTHROPIC ORGANIZATION SPEND CAP REACHED/g)).toHaveLength(1);
    expect(result.output).toContain('ANTHROPIC ORGANIZATION SPEND CAP REACHED: 1 companies paused until 2026-12-01. Raise the cap in the Console, then run ai-billing.mjs resume-spend-cap --all');
    expect(result.output).not.toContain('translation paused');
    expect(result.output).not.toContain('document_reader paused');
  });

  it('gives a rejected-key pause a stable identity and a concise actionable summary', async () => {
    const position = {
      ...cleanPosition(), paused: [{ feature: 'translation', reason: 'rejected_key', since: null, retry_at: null, detail: 'invalid key' }],
    };
    const first = await report(['--json'], position);
    const second = await report(['--json'], { ...position, anthropic_cost_usd: 30 });
    const firstAction = JSON.parse(first.output).fleet.actions[0];
    const secondAction = JSON.parse(second.output).fleet.actions[0];
    expect(firstAction).toEqual(secondAction);
    expect(firstAction).toMatchObject({ id: 'synthetic:pause:translation', summary: 'synthetic: translation paused for a key' });
    expect(firstAction.step).toContain('provider-keys.mjs --check');
  });
});
