import { useState } from 'react';
import { ChevronDown } from 'lucide-react';
import type { AppRecord } from '@/types';
import RelatedRecordsPanel from '@/pages/Records/components/RelatedRecordsPanel';
import RecordFilesPanel from '@/pages/Records/components/RecordFilesPanel';
import { recordFilesEnabled } from '@/lib/files/flags';
import { serviceOn } from '@/lib/services';
import ClientPortalsTab from './ClientPortalsTab';
import './clientTabs.css';

export default function LinkedRecordsTab({ client, isAr, canEdit, section }: { client: AppRecord; isAr: boolean; canEdit: boolean; section?: string }) {
  const [portalsOpen, setPortalsOpen] = useState(section === 'portals');
  return (
    <div className="client-tab" data-client-tab="linked">
      <div data-foreign-part className="client-tab__foreign"><RelatedRecordsPanel recordId={client.id} targetModelName="clients" titleAr="السجلات المرتبطة" titleEn="Linked records" /></div>
      {recordFilesEnabled() && <div data-foreign-part className="client-tab__foreign"><RecordFilesPanel modelId={client.model_id} recordId={client.id} /></div>}
      {serviceOn('/api/portal-registration') && (
        <details className="client-tab__card client-tab__disclosure" open={portalsOpen} onToggle={e => setPortalsOpen(e.currentTarget.open)}>
          <summary><ChevronDown className="client-tab__chevron" aria-hidden="true" />{isAr ? 'تسجيلات البوابات' : 'Portal registrations'}</summary>
          {portalsOpen && <ClientPortalsTab client={client} isAr={isAr} canEdit={canEdit} />}
        </details>
      )}
    </div>
  );
}
