/** Read-only synthetic health responses; selected only by the DEV-only account Vite configuration. */
export * from '../../../lib/health/report';
import type { HealthReport, ReleaseFacts } from '../../../lib/health/report';

if (!import.meta.env.DEV) throw new Error('Synthetic health is development-only.');
const now = '2026-11-19T10:00:00Z';
const params = new URLSearchParams(location.search);
let refused = false;
export const buildFacts = (): ReleaseFacts => ({ migrations: [['20261119000000_synthetic.sql', '0123456789abcdef']], accepted: [], switches: { 'synthetic.feature': false } });
export const loadServedVersion = async () => ({ sha: 'synthetic19', deployedAt: null });
export const loadHealth = async (): Promise<HealthReport> => {
  await new Promise((resolve) => setTimeout(resolve, 400));
  if (params.get('fail') === 'health' && !refused) { refused = true; throw new Error('42501 private database detail'); }
  return {
    generated_at: now, migrations: { recorded: 1, last_applied_at: now, files: [{ file: '20261119000000_synthetic.sql', sha256: '0123456789abcdef', applied_at: now }] },
    last_release: null, switches: [{ key: 'sample', label_ar: 'خدمة تجريبية', label_en: 'TEST service', on: false, value: null }],
    lines: [{ session_name: 'TEST line', label_ar: 'خط تجريبي', label_en: 'TEST line', purpose: 'TEST', phone_end: '0019', status: 'WORKING', provider: 'synthetic', pairing_enabled: false, inbound_enabled: true, down_since: null, last_good_at: now }],
    channels: [], blocked: [], jobs: [{ name: 'TEST-read-only-job', schedule: '0 * * * *', active: true, last_status: 'succeeded', last_started_at: now, last_finished_at: now, last_message: null, runs_24h: 24, failures_24h: 0 }],
  };
};
