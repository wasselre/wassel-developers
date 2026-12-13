import { expect, it, vi } from 'vitest';

vi.mock('@/stores/appStore', () => ({ useAppStore: () => undefined }));

import { rowDate } from './MaterialRow';

it('the list says the day without a zero, in Latin digits', () => {
  expect(rowDate('2026-12-04T09:00:00.000Z', false)).toBe('4 Dec 2026');
  expect(rowDate('2026-12-04T09:00:00.000Z', true)).toMatch(/^4 .+ 2026$/);
});
