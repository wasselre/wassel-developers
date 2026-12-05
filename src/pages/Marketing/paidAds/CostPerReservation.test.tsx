import { StrictMode } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useAppStore } from '@/stores/appStore';
import { riyadhDay } from '@/lib/deals/deals';
import { MODEL_LABEL, periodEndingToday } from '@/lib/campaignResults/format';
import { CostReportApiContext, type AttributionModel, type CostReport, type CostReportApi } from '@/lib/campaignResults/client';
import { CostPerReservation, type ReadReport } from './CostPerReservation';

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
// StrictMode runs every effect twice on mount, as the app does in development: a given report must still not be read.
const render = async (api: CostReportApi, alreadyRead?: ReadReport) => {
  useAppStore.setState({ language: 'en' });
  await act(async () => { ui = create(<StrictMode><CostReportApiContext.Provider value={api}><CostPerReservation days={90} alreadyRead={alreadyRead} /></CostReportApiContext.Provider></StrictMode>); });
};
const shown = () => JSON.stringify(ui.toJSON());
const choose = async (model: AttributionModel) => {
  const button = ui.root.findAllByType('button').find((b) => b.props.role === 'radio' && JSON.stringify(b.props.children).includes(MODEL_LABEL[model][1]))!;
  await act(async () => { button.props.onClick(); });
};

describe('cost per reservation: the report the page already read', () => {
  it('shows the report /m/results gave it and reads nothing on a fresh load', async () => {
    const api = fixture();
    await render(api, { from: period.from, to: period.to, model: 'last', report: report(period.from, period.to, 'last', 'TEST given by the page') });
    expect(api.report).not.toHaveBeenCalled();
    expect(shown()).toContain('TEST given by the page');
    await act(async () => ui.unmount());
  });

  it('reads afresh for the other model, and again when going back, as before', async () => {
    const api = fixture();
    await render(api, { from: period.from, to: period.to, model: 'last', report: report(period.from, period.to, 'last', 'TEST given by the page') });
    await choose('first');
    expect(api.report.mock.calls).toEqual([[period.from, period.to, 'first']]);
    expect(shown()).toContain('TEST read first');
    await choose('last');
    expect(api.report.mock.calls).toEqual([[period.from, period.to, 'first'], [period.from, period.to, 'last']]);
    expect(shown()).toContain('TEST read last');
    expect(shown()).not.toContain('TEST given by the page');
    await act(async () => ui.unmount());
  });

  it('reads for itself when the given report is for another period', async () => {
    const api = fixture();
    await render(api, { from: '2000-01-01', to: '2000-03-30', model: 'last', report: report('2000-01-01', '2000-03-30', 'last', 'TEST another period') });
    expect(api.report.mock.calls.at(-1)).toEqual([period.from, period.to, 'last']);
    expect(shown()).toContain('TEST read last');
    expect(shown()).not.toContain('TEST another period');
    await act(async () => ui.unmount());
  });

  it('reads for itself when nothing is given (Paid ads)', async () => {
    const api = fixture();
    await render(api);
    expect(api.report).toHaveBeenCalledWith(period.from, period.to, 'last');
    expect(shown()).toContain('TEST read last');
    await act(async () => ui.unmount());
  });
});
