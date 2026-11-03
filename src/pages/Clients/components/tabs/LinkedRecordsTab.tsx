import { useState } from 'react';
import type { AppRecord } from '@/types';
import RelatedRecordsPanel from '@/pages/Records/components/RelatedRecordsPanel';
import RecordFilesPanel from '@/pages/Records/components/RecordFilesPanel';
import { recordFilesEnabled } from '@/lib/files/flags';
import { serviceOn } from '@/lib/services';
import ClientPortalsTab from './ClientPortalsTab';

export default function LinkedRecordsTab({ client, isAr, canEdit, section }: { client: AppRecord; isAr: boolean; canEdit: boolean; section?: string }) {
  const [portalsOpen, setPortalsOpen] = useState(section === 'portals');
  return <div className="space-y-4">
    <RelatedRecordsPanel recordId={client.id} targetModelName="clients" titleAr="السجلات المرتبطة" titleEn="Linked records" />
    {recordFilesEnabled() && <RecordFilesPanel modelId={client.model_id} recordId={client.id} />}
    {serviceOn('/api/portal-registration') && <details className="card p-4" open={portalsOpen} onToggle={e => setPortalsOpen(e.currentTarget.open)}>
      <summary className="cursor-pointer text-sm font-semibold text-chocolate">{isAr ? 'تسجيلات البوابات' : 'Portal registrations'}</summary>
      {portalsOpen && <div className="mt-4"><ClientPortalsTab client={client} isAr={isAr} canEdit={canEdit} /></div>}
    </details>}
  </div>;
}
