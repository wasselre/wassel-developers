// Offline fleet-view behavior and source checks for the control app's design constraints.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import App from '../app/src/App';
import { createFakeFleetSource, fakeFleetCompanies } from '../app/src/data/fake';
import type { FleetSource } from '../app/src/data/fleet';
import { ControlI18nProvider, formatFleetDate, formatFleetTime, formatSummaryLabel, type Language } from '../app/src/i18n';
import FleetPage from '../app/src/pages/FleetPage';

const mounted: ReactTestRenderer[] = [];

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal('document', { documentElement: { lang: '', dir: '', style: { setProperty() {}, removeProperty() {} } }, title: '' });
  // The shared standard frame reads the screen width; these tests draw the computer layout.
  if (typeof window === 'undefined') {
    vi.stubGlobal('window', {
      matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }), location: { hash: '' },
      // The side menu opened out, as the person chose on this device (it starts folded otherwise).
      localStorage: { getItem: (key: string) => (key === 'wassel-hq:menu-open' ? '1' : null), setItem() {} },
      innerWidth: 1366, innerHeight: 900, scrollY: 0, scrollTo() {}, addEventListener() {}, removeEventListener() {},
      setTimeout: (fn: () => void, ms?: number) => setTimeout(fn, ms), clearTimeout: (id: ReturnType<typeof setTimeout>) => clearTimeout(id),
    });
  }
});

afterEach(async () => {
  for (const renderer of mounted.splice(0)) {
    await act(async () => renderer.unmount());
  }
  vi.unstubAllGlobals();
});

async function renderPage(source: FleetSource, language: Language = 'en', onSignOut?: () => void) {
  let renderer: ReactTestRenderer | undefined;
  await act(async () => {
    renderer = create(
      <ControlI18nProvider initialLanguage={language}>
        <FleetPage source={source} fakeMode={!onSignOut} onSignOut={onSignOut} />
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

function normalizedText(instance: ReactTestInstance): string {
  return textContent(instance).replace(/\s+/g, ' ');
}

const deniedSource: FleetSource = {
  rpc: async () => ({ data: null, error: { code: '42501', message: 'synthetic refusal' } }),
};

describe('fleet view', () => {
  it('renders every synthetic company and a text state for urgent alerts', async () => {
    const renderer = await renderPage(createFakeFleetSource());
    const text = normalizedText(renderer.root);
    for (const company of fakeFleetCompanies) expect(text).toContain(company.name_en);
    expect(text).toContain('Down');
    expect(text).toContain('worst: urgent');

    const healthyWithUrgentAlert = {
      ...fakeFleetCompanies[0]!, latest_health_ok: true, open_alert_count: 1, worst_alert_level: 'urgent' as const,
    };
    const urgentRenderer = await renderPage(createFakeFleetSource([healthyWithUrgentAlert]));
    expect(normalizedText(urgentRenderer.root)).toContain('Needs attention');
  });

  it('uses distinct Arabic state and release words', async () => {
    const renderer = await renderPage(createFakeFleetSource(), 'ar');
    const text = normalizedText(renderer.root);
    expect(text).toContain('لا تعمل');
    expect(text).toContain('معلّقة');
    expect(text).toContain('قيد الإنهاء');
    expect(text).toContain('موقوف مؤقتاً');

    const cancelled = { ...fakeFleetCompanies[0]!, last_release_result: 'stopped' };
    const cancelledRenderer = await renderPage(createFakeFleetSource([cancelled]), 'ar');
    expect(normalizedText(cancelledRenderer.root)).toContain('أُلغي');
  });

  it('writes the alert count and worst level clearly, and omits a zero count', async () => {
    const company = fakeFleetCompanies[1]!;
    const renderer = await renderPage(createFakeFleetSource([company]));
    expect(normalizedText(renderer.root)).toContain('2 · worst: needs action today');
    const arabic = await renderPage(createFakeFleetSource([company]), 'ar');
    expect(normalizedText(arabic.root)).toContain('2 · أهمها: خلال اليوم');

    const none = await renderPage(createFakeFleetSource([fakeFleetCompanies[0]!]));
    expect(normalizedText(none.root)).toContain('None');
    expect(normalizedText(none.root)).not.toContain('0 · None');
    const arabicNone = await renderPage(createFakeFleetSource([fakeFleetCompanies[0]!]), 'ar');
    expect(normalizedText(arabicNone.root)).toContain('لا توجد');
    expect(normalizedText(arabicNone.root)).not.toContain('0 · لا توجد');
  });

  it('selects singular, dual, and plural summary forms with Intl.PluralRules', () => {
    expect(formatSummaryLabel('companies', 1, 'ar')).toBe('شركة');
    expect(formatSummaryLabel('companies', 2, 'ar')).toBe('شركتان');
    expect(formatSummaryLabel('companies', 3, 'ar')).toBe('شركات');
    expect(formatSummaryLabel('companies', 11, 'ar')).toBe('شركة');
    expect(formatSummaryLabel('attention', 2, 'ar')).toBe('تحتاجان إلى انتباه');
    expect(formatSummaryLabel('urgentAlerts', 2, 'ar')).toBe('تنبيهان عاجلان مفتوحان');
    expect(formatSummaryLabel('companies', 1, 'en')).toBe('company');
    expect(formatSummaryLabel('companies', 2, 'en')).toBe('companies');
    expect(formatSummaryLabel('urgentAlerts', 1, 'en')).toBe('open urgent alert');
    expect(formatSummaryLabel('urgentAlerts', 3, 'en')).toBe('open urgent alerts');
  });

  it('shows the access permission and icon, with sign-out only in real mode', async () => {
    const sample = await renderPage(deniedSource);
    expect(normalizedText(sample.root)).toContain('You do not have access to the fleet view');
    expect(normalizedText(sample.root)).toContain('See the fleet');
    expect(sample.root.findAllByType('svg').length).toBeGreaterThan(0);
    expect(sample.root.findAllByType('button').some((button) => normalizedText(button).includes('Sign out'))).toBe(false);
    expect(sample.root.findAllByType('tr')).toHaveLength(0);
    expect(normalizedText(sample.root)).not.toContain('Sample Developer A');

    const signOut = vi.fn();
    const real = await renderPage(deniedSource, 'en', signOut);
    const button = real.root.findAllByType('button').find((item) => normalizedText(item).includes('Sign out'))!;
    await act(async () => button.props.onClick());
    expect(signOut).toHaveBeenCalledOnce();

    const arabic = await renderPage(deniedSource, 'ar');
    expect(normalizedText(arabic.root)).toContain('صلاحية عرض أسطول الشركات');
  });

  it('hides the cost column when the RPC returns null costs', async () => {
    const withoutCosts = fakeFleetCompanies.map((company) => ({ ...company, month_cost_usd: null }));
    const renderer = await renderPage(createFakeFleetSource(withoutCosts));
    const headers = renderer.root.findAllByType('th').map(textContent).join(' ');
    expect(headers).not.toContain("This month's cost");
    expect(headers).toContain('Company');
    expect(renderer.root.findAllByType('tbody')[0]!.findAllByType('tr')).toHaveLength(fakeFleetCompanies.length);
  });

  it('shows only the empty card refresh without a summary or quiet refresh', async () => {
    const renderer = await renderPage(createFakeFleetSource([], []));
    const text = normalizedText(renderer.root);
    expect(text).toContain('No companies yet');
    expect(text).not.toContain('0 companies');
    expect(text).not.toContain('Last updated');
    expect(renderer.root.findAllByType('tr')).toHaveLength(0);
    const refreshButtons = renderer.root.findAllByType('button').filter((button) => normalizedText(button).includes('Refresh the fleet'));
    expect(refreshButtons).toHaveLength(1);
    expect(refreshButtons[0]!.props.className).toContain('bg-brand-earth');
  });

  it('defaults to Arabic RTL and switches the banner and tab title with the language', async () => {
    let renderer: ReactTestRenderer | undefined;
    await act(async () => {
      renderer = create(<App source={createFakeFleetSource()} initialRoute={{ name: 'fleet' }} />);
      await flushPromises();
    });
    mounted.push(renderer!);
    expect(document.documentElement.lang).toBe('ar');
    expect(document.documentElement.dir).toBe('rtl');
    expect(document.title).toBe('(2) مقر وصل');
    expect(normalizedText(renderer!.root)).toContain('بيانات تجريبية — مقر وصل غير متصل بمشروع التحكم');

    const languageButton = renderer!.root.findAllByType('button').find((button) => normalizedText(button).includes('English'))!;
    await act(async () => languageButton.props.onClick());
    expect(document.documentElement.dir).toBe('ltr');
    expect(document.title).toBe('(2) Wassel HQ');
    expect(normalizedText(renderer!.root)).toContain('Sample data — Wassel HQ is not connected to the control project');
  });

  it('explains load failure and retries both RPCs', async () => {
    let failing = true;
    const healthy = createFakeFleetSource();
    const source: FleetSource = {
      rpc: vi.fn((name: string) => failing
        ? Promise.resolve({ data: null, error: { code: 'P0001', message: 'synthetic outage' } })
        : healthy.rpc(name)),
    };
    const renderer = await renderPage(source);
    const message = 'We could not read the fleet data: the control project connection failed. Nothing changed.';
    expect(normalizedText(renderer.root)).toContain(message);
    expect(source.rpc).toHaveBeenCalledTimes(2);

    failing = false;
    const retry = renderer.root.findAllByType('button').find((button) => normalizedText(button).includes('Try again'))!;
    await act(async () => {
      retry.props.onClick();
      await flushPromises();
    });
    expect(source.rpc).toHaveBeenCalledTimes(4);
    expect(normalizedText(renderer.root)).toContain('Sample Developer A');
    expect(normalizedText(renderer.root)).not.toContain(message);

    const arabic = await renderPage(deniedSource, 'ar');
    expect(normalizedText(arabic.root)).not.toContain('لم نتمكن من قراءة بيانات الأسطول');
    const failedArabic: FleetSource = { rpc: async () => ({ data: null, error: { code: 'P0001' } }) };
    const arabicError = await renderPage(failedArabic, 'ar');
    expect(normalizedText(arabicError.root)).toContain('لم نتمكن من قراءة بيانات الأسطول: الاتصال بمشروع التحكم لم ينجح. لم يتغيّر شيء.');
  });

  it('refreshes the ready view and shows its last updated time', async () => {
    const healthy = createFakeFleetSource();
    const source: FleetSource = { rpc: vi.fn((name: string) => healthy.rpc(name)) };
    const renderer = await renderPage(source);
    expect(normalizedText(renderer.root)).toMatch(/Last updated \d{1,2}:\d{2} [AP]M/);
    expect(normalizedText(renderer.root)).not.toContain('Just now');
    const refresh = renderer.root.findAllByType('button').find((button) => normalizedText(button).includes('Refresh the fleet'))!;
    await act(async () => {
      refresh.props.onClick();
      await flushPromises();
    });
    expect(source.rpc).toHaveBeenCalledTimes(4);
    expect(normalizedText(renderer.root)).toMatch(/Last updated \d{1,2}:\d{2} [AP]M/);
    expect(normalizedText(renderer.root)).not.toContain('Just now');
  });

  it('shows release dates and results, keeps full IDs in titles, and marks failures in danger colours', async () => {
    const company = fakeFleetCompanies[2]!;
    const renderer = await renderPage(createFakeFleetSource([company]));
    const text = normalizedText(renderer.root);
    expect(text).toContain('Sunday 8 November');
    expect(text).not.toContain(company.last_release_id!);
    expect(text).not.toContain('001122…334455');

    const titled = renderer.root.findAll((node) => node.props.title === company.last_release_id);
    expect(titled).toHaveLength(2);
    expect(titled[0]!.findAllByType('time')[0]!.props.dateTime).toBe('2026-11-08T07:08:09Z');
    const failures = renderer.root.findAll((node) => node.type === 'span'
      && node.props.style?.backgroundColor === '#F6DED8'
      && normalizedText(node) === 'Failed');
    expect(failures).toHaveLength(4);
    expect(failures.every((node) => node.props.style.color === '#8E2F22')).toBe(true);
  });

  it('formats recent Riyadh times relatively and older dates as B6.3 with Western digits', () => {
    const now = new Date('2026-11-12T12:00:00Z');
    expect(formatFleetDate('2026-11-08T01:30:00Z', 'en', now)).toBe('Sunday 8 November · 4:30 AM');
    const arabic = formatFleetDate('2026-11-08T01:30:00Z', 'ar', now);
    expect(arabic).toContain('نوفمبر');
    expect(arabic).toContain('4:30');
    expect(arabic).not.toMatch(/[٠-٩۰-۹]/u);
    expect(formatFleetDate('2026-11-12T10:00:00Z', 'en', now)).toBe('2 hours ago');
    expect(formatFleetDate('2026-11-12T10:00:00Z', 'ar', now)).toBe('قبل ساعتين');
    expect(formatFleetDate('2026-11-11T06:12:00Z', 'ar', now)).toBe('أمس 9:12 ص');
    expect(formatFleetDate('2026-11-12T12:00:00Z', 'en', now)).toBe('Just now');
    expect(formatFleetTime('2026-11-12T09:04:00Z', 'en')).toBe('12:04 PM');
    expect(formatFleetTime('2026-11-12T09:04:00Z', 'ar')).toBe('12:04 م');
    expect(formatFleetDate('2027-01-01T01:30:00Z', 'en', now)).toContain('January 2027');
  });
});

describe('control app design constraints', () => {
  it('uses no forbidden browser controls, overlays, colours, emoji, or Arabic-Indic digits', () => {
    const appRoot = fileURLToPath(new URL('../app/', import.meta.url));
    const files = listFiles(appRoot).filter(file => /\.(?:tsx?|html|css|mjs)$/.test(file) && !file.includes('/dist/'));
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
