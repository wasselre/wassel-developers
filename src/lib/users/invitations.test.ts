import { describe, it, expect, vi, beforeEach } from 'vitest';
const mock = vi.hoisted(() => ({ read: vi.fn() }));
vi.mock('../supabase', () => ({ supabase: { from: () => ({ select: () => ({ eq: () => ({ maybeSingle: mock.read }) }) }) } }));
import { confirmInvitationPerson } from './invitations';
beforeEach(() => { vi.clearAllMocks(); vi.useRealTimers(); });
describe('invitation persistence gate', () => {
  it('waits for the saved active identity instead of inviting before persistence', async () => {
    vi.useFakeTimers(); mock.read.mockResolvedValueOnce({ data: null, error: null }).mockResolvedValue({ data: { email: 'Person@example.invalid', is_active: true }, error: null });
    const pending = confirmInvitationPerson('person',' person@example.invalid ');
    await vi.advanceTimersByTimeAsync(200); expect(await pending).toBeNull(); expect(mock.read).toHaveBeenCalledTimes(2);
  });
  it('blocks persistence errors', async () => {
    mock.read.mockResolvedValue({ data: null, error: { message: 'denied' } });
    expect(await confirmInvitationPerson('person','person@example.invalid')).toContain('Could not confirm');
  });
  it.each([{ email: 'other@example.invalid', is_active: true },{ email: 'person@example.invalid', is_active: false }])('denies the wrong email or inactive person', async data => {
    vi.useFakeTimers(); mock.read.mockResolvedValue({ data, error: null });
    const pending = confirmInvitationPerson('person','person@example.invalid');
    await vi.advanceTimersByTimeAsync(3000); expect(await pending).toContain('not been saved online');
  });
});
