import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useAppStore } from '@/stores/appStore';
import { riyadhDay } from '@/lib/deals/deals';
import { MODEL_LABEL, periodEndingToday } from '@/lib/campaignResults/format';
import { CostReportApiContext, type AttributionModel, type CostReport, type CostReportApi } from '@/lib/campaignResults/client';
import { CostPerReservation } from './CostPerReservation';

const originalApp = useAppStore.getState();
afterEach(() => useAppStore.setState(originalApp, true));

const report = (from: string, to: string, model: AttributionModel, name: string): CostReport => ({
  from, to, model, currency: 'SAR', stamped_now: 0,
  coverage: { state: 'covered', covered_from: from, covered_to: to, last_success_at: null, enabled: true },
  campaigns: [{ campaign_id: '00000000-0000-4000-8000-000000000030', name, status: 'ACTIVE', meta_campaign_ids: ['700001'], spend: 1200, spend_status: 'known', spend_reason: null,
    arrivals: 4, visits: 2, signed: 1, cancelled_after_signing: 0, signed_time_unknown: 0, sold: 0, cost_per_signed: 1200, cost_reason: null }],
  unlinked_meta: [], unattributed: { signed: 0, signed_total: 1 }, reservations: null, can_correct: false,
});
const fixture = () => {
  const api = { report: vi.fn(async (from: string, to: string, model: AttributionModel) => report(from, to, model, `TEST read ${model}`)), correct: vi.fn(async () => undefined) };
  return api satisfies CostReportApi;
};
const period = periodEndingToday(90, riyadhDay(new Date()));
let ui: ReactTestRenderer;
// No StrictMode wrapper: react-test-renderer 18.3.1 runs effects once under it (legacy or concurrent root), so it would
// prove nothing. These tests cover one mount; StrictMode's second effect run happens only in local development.
const render = async (api: CostReportApi, alreadyRead?: CostReport) => {
  useAppStore.setState({ language: 'en' });
  await act(async () => { ui = create(<CostReportApiContext.Provider value={api}><CostPerReservation days={90} alreadyRead={alreadyRead} /></CostReportApiContext.Provider>); });
};
const shown = () => JSON.stringify(ui.toJSON());
const choose = async (model: AttributionModel) => {
  const button = ui.root.findAllByType('button').find((b) => b.props.role === 'radio' && JSON.stringify(b.props.children).includes(MODEL_LABEL[model][1]))!;
  await act(async () => { button.props.onClick(); });
};

describe('cost per reservation: the report the page already read', () => {
  it('shows the report /m/results gave it and reads nothing on a fresh load', async () => {
    const api = fixture();
    await render(api, report(period.from, period.to, 'last', 'TEST given by the page'));
    expect(api.report).not.toHaveBeenCalled();
    expect(shown()).toContain('TEST given by the page');
    await act(async () => ui.unmount());
  });

  it('reads afresh for the other model, and again when going back, as before', async () => {
    const api = fixture();
    await render(api, report(period.from, period.to, 'last', 'TEST given by the page'));
    await choose('first');
    expect(api.report.mock.calls).toEqual([[period.from, period.to, 'first', null, null, null]]);
    expect(shown()).toContain('TEST read first');
    await choose('last');
    expect(api.report.mock.calls).toEqual([[period.from, period.to, 'first', null, null, null], [period.from, period.to, 'last', null, null, null]]);
    expect(shown()).toContain('TEST read last');
    expect(shown()).not.toContain('TEST given by the page');
    await act(async () => ui.unmount());
  });

  it('reads for itself when the given report is for another period or model', async () => {
    for (const given of [report('2000-01-01', '2000-03-30', 'last', 'TEST another period'), report(period.from, period.to, 'first', 'TEST another model')]) {
      const api = fixture();
      await render(api, given);
      expect(api.report.mock.calls.at(-1)).toEqual([period.from, period.to, 'last', null, null, null]);
      expect(shown()).toContain('TEST read last');
      expect(shown()).not.toContain('TEST another');
      await act(async () => ui.unmount());
    }
  });

  it('reads for itself when nothing is given (Paid ads)', async () => {
    const api = fixture();
    await render(api);
    expect(api.report).toHaveBeenCalledWith(period.from, period.to, 'last', null, null, null);
    expect(shown()).toContain('TEST read last');
    await act(async () => ui.unmount());
  });
});
