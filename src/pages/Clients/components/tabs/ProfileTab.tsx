import type { AppModel, AppRecord } from '@/types';
import ClientBasicsForm from '../ClientBasicsForm';
import PreferredProjects from '../PreferredProjects';
import PreferencesTab from './PreferencesTab';

export default function ProfileTab({ client, model, isAr, canEdit, section }: {
  client: AppRecord; model: AppModel; isAr: boolean; canEdit: boolean; section?: string;
}) {
  return <div className="grid items-start gap-4 xl:grid-cols-2">
    <ClientBasicsForm key={client.id} client={client} model={model} isAr={isAr} canEdit={canEdit} />
    <div id="profile-preferences"><PreferencesTab client={client} clientsModel={model} isAr={isAr} canEdit={canEdit} /></div>
    <div className="xl:col-span-2"><PreferredProjects client={client} isAr={isAr} canEdit={canEdit} openDetails={section === 'options'} /></div>
  </div>;
}
