import RequireService from '@/components/guards/RequireService';
import CallingPage from './CallingPage';

export default function CallingRoute({ pollIntervalMs }: { pollIntervalMs?: number } = {}) {
  return <RequireService path="/api/telephony/connection"><CallingPage pollIntervalMs={pollIntervalMs} /></RequireService>;
}
