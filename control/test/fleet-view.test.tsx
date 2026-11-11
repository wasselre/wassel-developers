// Offline fleet-view behavior and source checks for the control app's design constraints.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import App from '../app/src/App';
import { createFakeFleetSource, fakeFleetCompanies } from '../app/src/data/fake';
import type { FleetSource } from '../app/src/data/fleet';
import { ControlI18nProvider, formatFleetDate, type Language } from '../app/src/i18n';
import FleetPage from '../app/src/pages/FleetPage';

const mounted: ReactTestRenderer[] = [];

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal('document', { documentElement: { lang: '', dir: '' } });
});

afterEach(async () => {
  for (const renderer of mounted.splice(0)) {
    await act(async () => renderer.unmount());
  }
  vi.unstubAllGlobals();
});

async function renderPage(source: FleetSource, language: Language = 'en') {
  let renderer: ReactTestRenderer | undefined;
  await act(async () => {
    renderer = create(
      <ControlI18nProvider initialLanguage={language}>
        <FleetPage source={source} />
      </ControlI18nProvider>,
    );
    await flushPromises();
  });
  mounted.push(renderer!);
  return renderer!;
}

async function flushPromises() {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

function textContent(instance: ReactTestInstance): string {
  return instance.children.map((child) => typeof child === 'string' ? child : textContent(child)).join(' ');
}

describe('fleet view', () => {
  it('renders every synthetic company and a text state for urgent alerts', async () => {
    const renderer = await renderPage(createFakeFleetSource());
    const text = textContent(renderer.root);
    for (const company of fakeFleetCompanies) expect(text).toContain(company.name_en);
    expect(text).toContain('Down');
    expect(text).toContain('Urgent');

    const healthyWithUrgentAlert = {
      ...fakeFleetCompanies[0]!,
      latest_health_ok: true,
      open_alert_count: 1,
      worst_alert_level: 'urgent' as const,
    };
    const urgentRenderer = await renderPage(createFakeFleetSource([healthyWithUrgentAlert]));
    expect(textContent(urgentRenderer.root)).toContain('Needs attention');
  });

  it('shows the access message and no company rows after a database refusal', async () => {
    const deniedSource: FleetSource = {
      rpc: async () => ({ data: null, error: { code: '42501', message: 'synthetic refusal' } }),
    };
    const renderer = await renderPage(deniedSource);
    expect(textContent(renderer.root)).toContain('You do not have access to the fleet view');
    expect(renderer.root.findAllByType('tr')).toHaveLength(0);
    expect(textContent(renderer.root)).not.toContain('Sample Developer A');
  });

  it('hides the cost column when the RPC returns null costs', async () => {
    const withoutCosts = fakeFleetCompanies.map((company) => ({ ...company, month_cost_usd: null }));
    const renderer = await renderPage(createFakeFleetSource(withoutCosts));
    const headers = renderer.root.findAllByType('th').map(textContent).join(' ');
    expect(headers).not.toContain("This month's cost");
    expect(headers).toContain('Company');
    expect(renderer.root.findAllByType('tbody')[0]!.findAllByType('tr')).toHaveLength(fakeFleetCompanies.length);
  });

  it('shows the empty state without table rows', async () => {
    const renderer = await renderPage(createFakeFleetSource([], []));
    expect(textContent(renderer.root)).toContain('No companies yet');
    expect(renderer.root.findAllByType('tr')).toHaveLength(0);
  });

  it('defaults to Arabic RTL and switches the sample banner with the language', async () => {
    let renderer: ReactTestRenderer | undefined;
    await act(async () => {
      renderer = create(<App source={createFakeFleetSource()} />);
      await flushPromises();
    });
    mounted.push(renderer!);
    expect(document.documentElement.lang).toBe('ar');
    expect(document.documentElement.dir).toBe('rtl');
    expect(textContent(renderer!.root)).toContain('بيانات تجريبية — مشروع التحكم غير متصل');

    const languageButton = renderer!.root.findAllByType('button').find((button) => textContent(button).includes('English'))!;
    await act(async () => languageButton.props.onClick());
    expect(document.documentElement.dir).toBe('ltr');
    expect(textContent(renderer!.root)).toContain('Sample data — the control project is not connected');
  });

  it('shows retry after an error and reloads both RPCs', async () => {
    let failing = true;
    const healthy = createFakeFleetSource();
    const source: FleetSource = {
      rpc: vi.fn((name: string) => failing
        ? Promise.resolve({ data: null, error: { code: 'P0001', message: 'synthetic outage' } })
        : healthy.rpc(name)),
    };
    const renderer = await renderPage(source);
    expect(textContent(renderer.root)).toContain('Could not load the fleet. Try again.');
    expect(source.rpc).toHaveBeenCalledTimes(2);

    failing = false;
    const retry = renderer.root.findAllByType('button').find((button) => textContent(button).includes('Try again'))!;
    await act(async () => {
      retry.props.onClick();
      await flushPromises();
    });
    expect(source.rpc).toHaveBeenCalledTimes(4);
    expect(textContent(renderer.root)).toContain('Sample Developer A');
    expect(textContent(renderer.root)).not.toContain('Could not load the fleet. Try again.');
  });

  it('formats Riyadh dates with Western digits and omits only the current year', () => {
    const now = new Date('2026-11-11T12:00:00Z');
    expect(formatFleetDate('2026-11-11T01:30:00Z', 'en', now)).toBe('Wednesday 11 November · 4:30 AM');
    const arabic = formatFleetDate('2026-11-11T01:30:00Z', 'ar', now);
    expect(arabic).toContain('نوفمبر');
    expect(arabic).toContain('4:30');
    expect(arabic).not.toMatch(/[٠-٩۰-۹]/u);
    expect(formatFleetDate('2027-01-01T01:30:00Z', 'en', now)).toContain('January 2027');
  });
});

describe('control app design constraints', () => {
  it('uses no forbidden browser controls, overlays, colours, emoji, or Arabic-Indic digits', () => {
    const appRoot = fileURLToPath(new URL('../app/', import.meta.url));
    const files = listFiles(appRoot);
    const forbidden = [
      /type\s*=\s*["'](?:date|datetime-local|time)["']/i,
      /<select\b/i,
      /(?:window\.)?(?:confirm|alert|prompt)\s*\(/,
      /fixed\s+inset-0/,
      /\p{Extended_Pictographic}/u,
      /[٠-٩۰-۹]/u,
    ];
    const allowedColours = new Set([
      '#F8F5E9', '#FFFFFF', '#302820', '#6B4226', '#E8D9C0', '#B8734F',
      '#8E2F22', '#F6DED8', '#2F5634', '#E2ECDF', '#8A7A6C',
    ]);

    for (const file of files) {
      const content = readFileSync(file, 'utf8');
      for (const pattern of forbidden) expect(content, `${file} matched ${pattern}`).not.toMatch(pattern);
      const colours = content.match(/#[0-9a-fA-F]{6}\b/g) ?? [];
      for (const colour of colours) expect(allowedColours.has(colour.toUpperCase()), `${file}: ${colour}`).toBe(true);
    }
    expect(files.length).toBeGreaterThan(5);
  });

  it('uses only clearly fake project refs in the shared fake', () => {
    for (const company of fakeFleetCompanies) expect(company.ref).toMatch(/^fake.*\d$/);
  });
});

function listFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    return entry.isDirectory() ? listFiles(path) : [path];
  });
}
