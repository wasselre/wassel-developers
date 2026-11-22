import { beforeEach, describe, expect, it } from 'vitest';
import { EjarError } from './errors';
import { FAKE_TECHHUB_DIRECT, FakeTechHub } from './fakeTechHub';
import { checkRentalScoreRequest, normaliseMobile, rentalScoreState, TechHubClient, type RentalScoreRequestInput } from './techhub';

/** Synthetic 10-digit IDs built at runtime: never a real person's number. */
const syntheticId = (first: '1' | '2') => first + String(Math.floor(Math.random() * 1e9)).padStart(9, '0');
const syntheticMobile = () => '05' + String(Math.floor(Math.random() * 1e8)).padStart(8, '0');

const tenant = (over: Partial<RentalScoreRequestInput> = {}): RentalScoreRequestInput => ({
  tenantIdNumber: syntheticId('1'), tenantIdType: 'national_id', tenantMobile: syntheticMobile(), ...over,
});

async function expectEjarError(p: Promise<unknown>, kind: string): Promise<EjarError> {
  const e = await p.then(() => null, (x: unknown) => x);
  expect(e).toBeInstanceOf(EjarError);
  expect((e as EjarError).kind).toBe(kind);
  return e as EjarError;
}

describe('Tech Hub rental score against the fake Ejar', () => {
  let fake: FakeTechHub;
  let boUuid: string;
  let hub: TechHubClient;
  beforeEach(() => {
    fake = new FakeTechHub();
    boUuid = fake.addOffice();
    hub = TechHubClient.create(fake.connection, fake.fetch, boUuid);
  });

  it('happy path: request, consent, score ready, PDF downloaded', async () => {
    const input = tenant();
    const req = await hub.requestScore(input);
    expect(req.state).toBe('pending');
    expect(req.rawStatus).toBe('pending_consent');
    expect(req.requestId).toBeTruthy();

    fake.tenantConsents(req.requestId);
    fake.finishScoring(req.requestId, 731);
    const status = await hub.checkStatus(req.requestId);
    expect(status).toMatchObject({ requestId: req.requestId, state: 'ready', score: 731 });

    const report = await hub.getReportIfReady(req.requestId);
    expect(new TextDecoder().decode(report.pdf.slice(0, 5))).toBe('%PDF-');

    // Paths under /api/e3co (UAT-07), raw JWT, X-EPID and the office's BO UUID (UAT-04).
    const submit = fake.requests.find(r => r.method === 'POST' && r.url.endsWith('/submitConsentRequest'))!;
    expect(submit.url).toBe(`${FAKE_TECHHUB_DIRECT}/api/e3co/tech-hub/v3/rental-score/submitConsentRequest`);
    expect(submit.headers.authorization).toMatch(/^fake\.jwt\./);
    expect(submit.headers['x-epid']).toBe(fake.epId);
    expect(submit.headers['x-client-bo-uuid']).toBe(boUuid);
    expect((submit.body as { data: { attributes: Record<string, unknown> } }).data.attributes).toEqual({
      id_number: input.tenantIdNumber, id_type: 'national_id', mobile_number: input.tenantMobile,
    });
    const download = fake.requests.find(r => r.url.includes('/getScoreReport'))!;
    expect(new URL(download.url).searchParams.get('request_id')).toBe(req.requestId);
  });

  it('stays pending until the tenant consents and the score is finished; refuses the report meanwhile', async () => {
    const { requestId } = await hub.requestScore(tenant());

    expect((await hub.checkStatus(requestId)).state).toBe('pending');
    const early = await expectEjarError(hub.getReportIfReady(requestId), 'safety');
    expect(early.messageAr).toContain('لم يوافق المستأجر');
    expect(fake.requests.some(r => r.url.includes('/getScoreReport'))).toBe(false);

    fake.tenantConsents(requestId);
    const consented = await hub.checkStatus(requestId);
    expect(consented).toMatchObject({ state: 'pending', rawStatus: 'consented', score: null });

    fake.finishScoring(requestId);
    expect((await hub.checkStatus(requestId)).state).toBe('ready');
    await expect(hub.getReportIfReady(requestId)).resolves.toMatchObject({ requestId });
  });

  it('refuses bad input before anything is sent (no login, no call)', async () => {
    await expectEjarError(hub.requestScore(tenant({ tenantIdNumber: '12345' })), 'safety');
    await expectEjarError(hub.requestScore(tenant({ tenantIdNumber: syntheticId('2'), tenantIdType: 'national_id' })), 'safety');
    await expectEjarError(hub.requestScore(tenant({ tenantIdNumber: syntheticId('1'), tenantIdType: 'resident_id' })), 'safety');
    await expectEjarError(hub.requestScore(tenant({ tenantIdType: 'passport' as never })), 'safety');
    await expectEjarError(hub.requestScore(tenant({ tenantMobile: '0123' })), 'safety');
    await expectEjarError(hub.checkStatus(''), 'safety');
    await expectEjarError(hub.checkStatus('abc/../../contracts'), 'safety');
    await expectEjarError(hub.getScoreReport('id with spaces'), 'safety');
    expect(fake.requests).toHaveLength(0);

    expect(() => TechHubClient.create(fake.connection, fake.fetch, '')).toThrow(/BO UUID/);
  });

  it('gives the problems in Arabic and English for the screen', () => {
    const problems = checkRentalScoreRequest(tenant({ tenantIdNumber: syntheticId('2'), tenantMobile: 'x' }));
    expect(problems.map(p => p.field)).toEqual(['tenantIdNumber', 'tenantMobile']);
    expect(problems[0]!.ar).toContain('1');
    expect(checkRentalScoreRequest(tenant({ tenantIdNumber: syntheticId('2'), tenantIdType: 'resident_id', tenantMobile: undefined }))).toEqual([]);
  });

  it('sends a normalised mobile and leaves it out when not given', async () => {
    const digits = syntheticMobile().slice(1); // 5XXXXXXXX
    await hub.requestScore(tenant({ tenantMobile: `+966 ${digits}` }));
    await hub.requestScore(tenant({ tenantMobile: undefined }));
    const bodies = fake.requests.filter(r => r.method === 'POST' && r.url.endsWith('/submitConsentRequest'))
      .map(r => (r.body as { data: { attributes: Record<string, unknown> } }).data.attributes);
    expect(bodies[0]!.mobile_number).toBe(`0${digits}`);
    expect('mobile_number' in bodies[1]!).toBe(false);
  });

  it('a refused or expired consent is reported, and the report is never requested', async () => {
    const a = await hub.requestScore(tenant());
    fake.tenantRefuses(a.requestId);
    expect((await hub.checkStatus(a.requestId)).state).toBe('refused');
    await expectEjarError(hub.getReportIfReady(a.requestId), 'safety');

    const b = await hub.requestScore(tenant());
    fake.expire(b.requestId);
    expect((await hub.checkStatus(b.requestId)).state).toBe('expired');

    // Asking Ejar directly for a report that is not ready: Ejar's own refusal comes back.
    const e = await expectEjarError(hub.getScoreReport(a.requestId), 'validation');
    expect(e.messageAr).toBe('تقرير التقييم غير جاهز');
  });

  it('maps Ejar errors: unknown request, other office, duplicate, office not approved, outage', async () => {
    await expectEjarError(hub.checkStatus('00000000-0000-4000-9000-999999999999'), 'not_found');

    const { requestId } = await hub.requestScore(tenant());
    const otherOffice = TechHubClient.create(fake.connection, fake.fetch, fake.addOffice());
    await expectEjarError(otherOffice.checkStatus(requestId), 'not_found');

    const same = tenant();
    await hub.requestScore(same);
    await expectEjarError(hub.requestScore(same), 'conflict');

    const pending = TechHubClient.create(fake.connection, fake.fetch, fake.addOffice(false));
    await expectEjarError(pending.requestScore(tenant()), 'auth');

    fake.failNext(503);
    const outage = await expectEjarError(hub.checkStatus(requestId), 'unavailable');
    expect(outage.retryable).toBe(true);
  });

  it('refuses a report that is not a PDF', async () => {
    const { requestId } = await hub.requestScore(tenant());
    fake.tenantConsents(requestId);
    fake.finishScoring(requestId);
    fake.sendNonPdfReport();
    await expectEjarError(hub.getScoreReport(requestId), 'unexpected');
  });

  it('honours a configured base URL and request id parameter name', async () => {
    const custom = TechHubClient.create(fake.connection, fake.fetch, boUuid, { baseUrl: `${FAKE_TECHHUB_DIRECT}/api/e3co/`, requestIdParam: 'request_id' });
    const { requestId } = await custom.requestScore(tenant());
    await custom.checkStatus(requestId);
    const renamed = TechHubClient.create(fake.connection, fake.fetch, boUuid, { requestIdParam: 'id' });
    await renamed.checkStatus(requestId).catch(() => undefined);
    expect(new URL(fake.requests.at(-1)!.url).searchParams.get('id')).toBe(requestId);
  });
});

describe('rental score helpers', () => {
  it('maps status words, and never treats an unknown word as ready', () => {
    expect(rentalScoreState('PENDING_CONSENT')).toBe('pending');
    expect(rentalScoreState('in progress')).toBe('pending');
    expect(rentalScoreState('Completed')).toBe('ready');
    expect(rentalScoreState('rejected')).toBe('refused');
    expect(rentalScoreState('expired')).toBe('expired');
    expect(rentalScoreState('failed')).toBe('failed');
    expect(rentalScoreState('approved_by_magic')).toBe('unknown');
    expect(rentalScoreState(null)).toBe('unknown');
  });

  it('normalises Saudi mobiles', () => {
    expect(normaliseMobile('0512345678')).toBe('0512345678');
    expect(normaliseMobile('+966512345678')).toBe('0512345678');
    expect(normaliseMobile('966 51 234 5678')).toBe('0512345678');
    expect(normaliseMobile('0412345678')).toBeNull();
  });
});
