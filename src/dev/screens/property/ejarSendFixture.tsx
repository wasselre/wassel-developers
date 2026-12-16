/**
 * «إرسال العقد إلى إيجار» on sample data (?screen=ejar-send&send=<state>), for property.mjs at 390 and 1366 in Arabic and
 * English. Only the send step's read is stood in (EjarApi.send); nothing calls /api/ejar unless a pop-up's main button is
 * pressed, which the check never does. States: none, sending, refused (with its next step), waiting (for the parties),
 * pdf (fetch the file), archive (the day-5 warning), manual (greyed), fail (a failed read), loading.
 */
import { ejarApi, EjarApiContext, type EjarApi, type EjarSendRead, type LeaseReadiness } from '@/lib/propertyManagement/ejar';
import { EjarSendStep } from '@/pages/PropertyManagement/EjarConnector';
import { PmCard } from '@/pages/PropertyManagement/standardPm';

export const EJAR_SEND_STATES = ['none', 'sending', 'refused', 'waiting', 'pdf', 'archive', 'manual', 'fail', 'loading'] as const;
export type EjarSendState = (typeof EJAR_SEND_STATES)[number];

const can = { send: true };
const soon = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();

export function ejarSendRead(state: EjarSendState): EjarSendRead {
  switch (state) {
    case 'sending': return { status: 'running', step: 'units', sending: true, mode: 'connector', cancellable: true, can };
    case 'refused': return { status: 'refused', step: 'brokerage', mode: 'connector', cancellable: true, fees_needed: true, can,
      refusal: { code: 'ejar_brokerage_missing', step: 'brokerage', next: 'create_agreement', owners: ['SYNTHETIC owner'] } };
    case 'waiting': return { status: 'awaiting_parties', step: 'awaiting_parties', contract_number: '10027366001', mode: 'connector', cancellable: false, can };
    case 'pdf': return { status: 'registered', step: 'document', contract_number: '10027366001', pdf_pending: true, mode: 'connector', cancellable: false, can,
      refusal: { code: 'pdf_not_offered', step: 'document', next: 'fetch_pdf', owners: [] } };
    case 'archive': return { status: 'running', step: 'financial', sending: false, archive_by: soon(1), mode: 'connector', cancellable: true, fees_needed: true, can };
    case 'manual': return { status: 'none', mode: 'manual', can };
    default: return { status: 'none', mode: 'connector', can };
  }
}

const ready: LeaseReadiness = { lease_id: 'lease-send-1', ready: true, errors: 0, warnings: 0, items: [],
  derived: { contract_type: 'residential', billing_type: 'quarterly', contract_start_date: '2027-02-01', contract_end_date: '2028-01-31', annual_rent: 60000 }, checked_at: '' };

export function EjarSendPreview({ state, ar }: { state: EjarSendState; ar: boolean }) {
  const api: EjarApi = { ...ejarApi, send: async () => {
    if (state === 'fail') throw new Error('SYNTHETIC read failed');
    if (state === 'loading') return new Promise<EjarSendRead>(() => undefined);
    return ejarSendRead(state);
  } };
  return <EjarApiContext.Provider value={api}>
    <PmCard title={ar ? 'إرسال العقد L-SYN-1 إلى إيجار' : 'Send lease L-SYN-1 to Ejar'}>
      <EjarSendStep leaseId="lease-send-1" readiness={ready} onSent={() => undefined} />
    </PmCard>
  </EjarApiContext.Provider>;
}
