import React from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import '../../src/index.css';
import i18n from '../../src/lib/i18n';
import { useAppStore } from '../../src/stores/appStore';
import UnitsInventory from '../../src/pages/Projects/components/UnitsInventory';
import DynamicField from '../../src/pages/Records/components/DynamicField';
const fixture = await (await fetch('/.inventory-qa/bootstrap')).json();
await i18n.changeLanguage('en');
useAppStore.setState({ models: fixture.models, records: Object.groupBy(fixture.records, (record: any) => record.model_id),
  users: fixture.users, roles: [], profiles: [{ id: 'ed8349bc-e083-46cb-9bcb-34727fb7fb78', is_admin: true, model_permissions: [] } as any],
  currentUserId: fixture.ids.user, language: 'en', previewProfileId: null });
function App() {
  const language = useAppStore(state => state.language);
  const [tab, setTab] = React.useState('inventory');
  const [data, setData] = React.useState<Record<string,unknown>>({
    farz_unit_id: '0002007253152', unit_levels: ['ارضي','اول'], ownership_land_share_percent: 7.614,
    project_parcels: [{ parcel_reference: 'WEST', plan_number: '1343', parcel_number: '2/6/450', parent_title_number: '5187616123900000', land_area_m2: 2080 }],
  });
  const model = fixture.models.find((item: any) => item.name === (tab === 'project' ? 'all_projects' : 'units'));
  return <MemoryRouter><div className="p-4 space-y-5">
    <div className="flex flex-wrap gap-3 bg-amber-100 p-3">
      <span>LOCAL QA · Synthetic records · No remote connections</span>
      {['inventory','project','unit'].map(value => <button key={value} onClick={() => setTab(value)}>{value}</button>)}
      <button onClick={() => { const next = language === 'en' ? 'ar' : 'en'; useAppStore.setState({language:next}); void i18n.changeLanguage(next); }}>{language === 'en' ? 'العربية' : 'English'}</button>
    </div>
    {tab === 'inventory' ? <UnitsInventory projectId={fixture.ids.project} isAr={language === 'ar'}/> :
      model.schema.sections.filter((section: any) => ['Land, titles and buildings','Permits and certificates','Subdivision identity','Registered areas and ownership','Unit levels'].includes(section.label_en))
        .map((section: any) => <section key={section.id} className="card p-4 space-y-3">
          <h2>{language === 'ar' ? section.label_ar : section.label_en}</h2>
          {section.fields.map((field: any) => <DynamicField key={field.id} field={field} value={data[field.name]} recordData={data} modelId={model.id}
            onChange={value => setData(current => ({...current,[field.name]:value}))}/>)}</section>)}
  </div></MemoryRouter>;
}
createRoot(document.getElementById('root')!).render(<App/>);
