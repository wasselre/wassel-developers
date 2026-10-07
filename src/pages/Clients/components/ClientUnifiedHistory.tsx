import { useMemo } from 'react';
import ManyChatMirror from '@/pages/Chats/components/ManyChatMirror';
import { clientHistoryApi } from '@/lib/manychatClientLinks/client';

export default function ClientUnifiedHistory({ clientId, isAr, api }: {
  clientId: string; isAr: boolean; api?: ReturnType<typeof clientHistoryApi>;
}) {
  const scopedApi = useMemo(() => api ?? clientHistoryApi(clientId), [api, clientId]);
  return <div className="h-[65vh] min-h-96 flex flex-col overflow-hidden rounded-xl border border-sand/20 bg-white">
    <ManyChatMirror key={clientId} isAr={isAr} api={scopedApi} />
  </div>;
}
