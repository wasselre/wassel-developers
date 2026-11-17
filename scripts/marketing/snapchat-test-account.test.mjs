import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { accountRequest, run } from './snapchat-test-account.mjs';

const video = join(mkdtempSync(join(tmpdir(), 'snap-sr4-')), 'tour.mp4');
writeFileSync(video, 'synthetic video bytes');
const args = ['--org', 'org_synthetic', '--billing-center', 'billing_synthetic', '--name', 'S-R4 test', '--advertiser', 'Synthetic', '--video', video];
const json = body => new Response(JSON.stringify(body), { status: 200 });

describe('Snapchat S-R4 test account script', () => {
  it('asks for test: true and the housing flag, as documented', () => {
    expect(accountRequest({ org: 'org_synthetic', billingCenter: 'billing_synthetic', name: 'n', advertiser: 'a', currency: 'USD', timezone: 'Asia/Riyadh' }).body.adaccounts[0])
      .toMatchObject({ test: true, regulations: { restricted_delivery_signals: true }, billing_type: 'REVOLVING', currency: 'USD' });
  });

  it('only prints the requests by default and never reads the token', async () => {
    const fetcher = vi.fn();
    const lines = [];
    const result = await run(args, { fetcher, env: { SNAP_ACCESS_TOKEN: 'secret-token' }, log: (...parts) => lines.push(parts.join(' ')) });
    expect(result).toEqual({ applied: false });
    expect(fetcher).not.toHaveBeenCalled();
    const printed = lines.join('\n');
    expect(printed).toContain('POST https://adsapi.snapchat.com/v1/organizations/org_synthetic/adaccounts');
    expect(printed).toContain('"test": true');
    expect(printed).not.toContain('secret-token');
  });

  it('with --apply needs the token, then sends account, media and upload in order and checks test: true', async () => {
    await expect(run([...args, '--apply'], { fetcher: vi.fn(), env: {}, log: () => {} })).rejects.toThrow(/SNAP_ACCESS_TOKEN/);
    const fetcher = vi.fn(async url => String(url).endsWith('/adaccounts')
      ? json({ request_status: 'SUCCESS', adaccounts: [{ sub_request_status: 'SUCCESS', adaccount: { id: 'acct_new', test: true, currency: 'USD' } }] })
      : String(url).endsWith('/media')
        ? json({ request_status: 'SUCCESS', media: [{ sub_request_status: 'SUCCESS', media: { id: 'media_new', media_status: 'PENDING_UPLOAD' } }] })
        : json({ request_status: 'SUCCESS', result: { id: 'media_new', media_status: 'READY' } }));
    expect(await run([...args, '--apply'], { fetcher, env: { SNAP_ACCESS_TOKEN: 't' }, log: () => {} })).toEqual({ applied: true, adAccountId: 'acct_new', mediaId: 'media_new' });
    expect(fetcher.mock.calls.map(call => String(call[0]))).toEqual([
      'https://adsapi.snapchat.com/v1/organizations/org_synthetic/adaccounts',
      'https://adsapi.snapchat.com/v1/adaccounts/acct_new/media',
      'https://adsapi.snapchat.com/v1/media/media_new/upload',
    ]);
    const notTest = vi.fn(async () => json({ request_status: 'SUCCESS', adaccounts: [{ sub_request_status: 'SUCCESS', adaccount: { id: 'acct_live', test: false } }] }));
    await expect(run([...args, '--apply'], { fetcher: notTest, env: { SNAP_ACCESS_TOKEN: 't' }, log: () => {} })).rejects.toThrow(/without test: true/);
    expect(notTest).toHaveBeenCalledTimes(1);
  });
});
