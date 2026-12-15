import { describe, expect, it, vi } from 'vitest';
import { runAction, type DueAction } from './actions';

const base: DueAction = { id: 'a1', kind: 'pause', platform: 'meta', target: { meta_id: '12345678' }, campaign_id: 'c1', meta_campaign_ids: ['99999999'] };

describe('campaign actions', () => {
  it('never sends anything while changing ads at Meta is off', async () => {
    const pause = vi.fn();
    const r = await runAction(base, { managementOn: () => false, pause });
    expect(r).toMatchObject({ status: 'waiting', waiting_for: 'platform_changes_off' });
    expect(pause).not.toHaveBeenCalled();
  });

  it('pauses through the existing Meta path when it is on', async () => {
    const pause = vi.fn().mockResolvedValue({ id: 'ch', status: 'confirmed' });
    const r = await runAction(base, { managementOn: () => true, pause });
    expect(pause).toHaveBeenCalledWith('12345678');
    expect(r.status).toBe('done');
  });

  it('stops every Meta campaign of the app campaign, and reports a refusal as failed', async () => {
    const pause = vi.fn().mockResolvedValueOnce({ id: 'x', status: 'confirmed' }).mockResolvedValueOnce({ id: 'y', status: 'rejected', reason: 'meta_error_100' });
    const r = await runAction({ ...base, kind: 'stop_campaign', meta_campaign_ids: ['11111111', '22222222'] }, { managementOn: () => true, pause });
    expect(pause).toHaveBeenCalledTimes(2);
    expect(r.status).toBe('failed');
  });

  it('anything that spends waits for a person, whatever the switches say', async () => {
    const pause = vi.fn();
    for (const [kind, waiting] of [['launch', 'launch_by_person'], ['raise_budget', 'budget_approval'], ['shift_budget', 'spending_off'], ['resume', 'spending_off']] as const) {
      expect(await runAction({ ...base, kind }, { managementOn: () => true, pause })).toMatchObject({ status: 'waiting', waiting_for: waiting });
    }
    expect(pause).not.toHaveBeenCalled();
  });

  it('other platforms and unknown objects wait', async () => {
    const pause = vi.fn();
    expect(await runAction({ ...base, platform: 'tiktok' }, { managementOn: () => true, pause })).toMatchObject({ waiting_for: 'not_supported_on_platform' });
    expect(await runAction({ ...base, target: {} }, { managementOn: () => true, pause })).toMatchObject({ waiting_for: 'no_platform_object' });
    expect(pause).not.toHaveBeenCalled();
  });
});
