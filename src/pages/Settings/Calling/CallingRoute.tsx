import RequireService from '@/components/guards/RequireService';
import CallingPage from './CallingPage';

export default function CallingRoute() {
  return <RequireService path="/api/telephony/connection"><CallingPage /></RequireService>;
}
