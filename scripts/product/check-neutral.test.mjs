import { describe, expect, it } from 'vitest';
import { findFacts, fleetCompanyPatterns, isScanned } from './check-neutral.mjs';
import { neutralizePath, neutralizeText, TEXT_RULES } from './neutralize.mjs';

const LEGACY_TEXT_RULES = [
  [/alkhoyool-os-wassel1\.vercel\.app/g, 'wassel-developers.vercel.app'],
  [/alkhoyool-os\.vercel\.app/g, 'wassel-developers.vercel.app'],
  [/alkhoyool\.wassel\.re/g, 'demo.app.wassel.re'],
  [/Alkhoyool OS/g, 'Wassel for Developers'],
  [/alkhoyool-os/g, 'wassel-developers'],
  [/(\d{14})_alkhoyool_/g, '$1_'],
  [/\bALKHOYOOL_/g, 'APP_'],
  [/\bALKHOYOOL\b/g, 'APP'],
  [/\bALK_/g, 'APP_'],
  [/\balkhoyool_/g, 'app_'],
  [/_alkhoyool_/g, '_app_'],
  [/\balkhoyool\.(?!com\b|ts\b|test\b|tsx\b|md\b|sa\b)([a-z_]+)/g, 'app.$1'],
  [/\balkhoyool-/g, 'app-'],
  [/\balkhoyool([A-Z])/g, 'app$1'],
  [/\bAlkhoyool([A-Z])/g, 'App$1'],
  [/\balk_/g, 'app_'],
  [/\balk-/g, 'app-'],
  [/\balk([A-Z])/g, 'app$1'],
  [/\bAlk([A-Z])/g, 'App$1'],
  [/\balkhoyool\b/g, 'app'],
];

const RULE_SAMPLE = [
  'alkhoyool-os-wassel1.vercel.app alkhoyool-os.vercel.app alkhoyool.wassel.re',
  'Alkhoyool OS alkhoyool-os 20261101000000_alkhoyool_widget.sql',
  'ALKHOYOOL_SETTING ALKHOYOOL ALK_HELPER alkhoyool_function x_alkhoyool_y',
  'alkhoyool.inventory_action alkhoyool.com alkhoyool.ts alkhoyool.test alkhoyool.tsx alkhoyool.md alkhoyool.sa',
  'alkhoyool-worker alkhoyoolThing AlkhoyoolThing alk_helper alk-helper alkThing AlkThing alkhoyool',
].join('\n');

describe('named neutralization sources', () => {
  it('keeps the Alkhoyool JSON rules byte-identical to the old inline rules', () => {
    const legacy = LEGACY_TEXT_RULES.reduce((out, [from, to]) => out.replace(from, to), RULE_SAMPLE);
    expect(neutralizeText(RULE_SAMPLE)).toBe(legacy);
    expect(neutralizeText(RULE_SAMPLE, 'alkhoyool')).toBe(legacy);
    expect(TEXT_RULES.map(([from, to]) => [from.source, from.flags, to])).toEqual(
      LEGACY_TEXT_RULES.map(([from, to]) => [from.source, from.flags, to]),
    );
  });

  it('leaves Marketers names and paths alone while no rename is verified', () => {
    const text = 'wassell_clients mos_content alkhoyool_clients';
    expect(neutralizeText(text, 'marketers')).toBe(text);
    expect(neutralizePath('worker/src/alkhoyool-file.ts', 'marketers')).toBe('worker/src/alkhoyool-file.ts');
  });

  it('retains the existing Alkhoyool path mapping by default', () => {
    expect(neutralizePath('supabase/migrations/20261101000000_alkhoyool_widget.sql'))
      .toBe('supabase/migrations/20261101000000_widget.sql');
    expect(neutralizePath('infra/AlkhoyoolFile/alkhoyool-file')).toBe('infra/AppFile/app-file');
  });
});

describe('company facts in runtime files', () => {
  it('finds each kind of fact, with its line', () => {
    const found = findFacts(['ok', 'from Alkhoyool Alarabia', 'الخيول العربية', 'call 920006015', 'tel:+966539488231', 'x 920018322', 'color:#4C3C70', 'Samma - IG1', 'SA9480000454608016990120', 'SA94 8000 0454 6080 1699 0120'].join('\n'));
    expect(found.map((f) => f.line)).toEqual([2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(new Set(found.map((f) => f.label))).toEqual(new Set(['source company name', 'source company phone', 'source brand colour', 'source project name', 'IBAN']));
  });
  it('ignores any case of the name, phone or colour', () => {
    expect(findFacts('ALKHOYOOL alkhoyool #4c3c70 SAMMA')).toHaveLength(4);
  });
  it('finds another country\'s IBAN by its check digits, spaced or not', () => {
    expect(findFacts('AE070331234567890123456 GB82 WEST 1234 5698 7654 32')).toHaveLength(2);
    expect(findFacts('AE070331234567890123457 AB12CD34EF56GH78 TX42HOUSE1234567')).toEqual([]);
  });
  it('finds only the published Wassel brokerage phone and named projects', () => {
    const found = findFacts('اتصل +966 556546238 أو 0556546238 بشأن مينا ٥٢ والماجدية 163 وأكنان 23 وريا النخيل');
    expect(found.filter((fact) => fact.label === 'Wassel brokerage phone')).toHaveLength(2);
    expect(found.filter((fact) => fact.label === 'Wassel brokerage project')).toHaveLength(4);
    expect(findFacts('966554620315 0554446109')).toEqual([]);
  });
  it('loads fleet slugs and display names, except the generic test slug', () => {
    const patterns = fleetCompanyPatterns({ companies: {
      test: { slug: 'test', nameEn: 'Test Developer' },
      mena: { slug: 'mena', nameEn: 'Mena', nameAr: 'مينا' },
    } });
    const found = findFacts('test Test Developer mena MENA مينا menaSetup', patterns);
    expect(found.map((fact) => fact.found)).toEqual(['Test Developer', 'mena', 'MENA', 'مينا']);
  });
  it('does not treat the vendor prefixes as company facts', () => {
    expect(findFacts('wassell_record wassell_can_access_file mos_content')).toEqual([]);
  });
  it('leaves neutral text alone', () => {
    expect(findFacts('من {{company}} summary 966500000001 #6B4226 SA[0-9]{22}')).toEqual([]);
  });
  it('scans migrations and code, and skips what never ships', () => {
    expect(isScanned('supabase/migrations/20261020090000_reservation_signing.sql')).toBe(true);
    expect(isScanned('src/pages/Login.tsx')).toBe(true);
    expect(isScanned('docs/reservation-tool.md')).toBe(false);
    expect(isScanned('AGENTS.md')).toBe(false);
    expect(isScanned('scripts/product/neutralize.mjs')).toBe(false);
    expect(isScanned('fleet/companies.json')).toBe(false);
    expect(isScanned('.env.example')).toBe(false);
    expect(isScanned('public/brand/fonts/Tajawal-Bold.woff2')).toBe(false);
  });
});
