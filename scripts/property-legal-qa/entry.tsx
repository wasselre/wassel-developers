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
  const [message,setMessage] = React.useState('');
  const [data, setData] = React.useState<Record<string,unknown>>({
    farz_unit_id: '0002007253152', unit_levels: ['ارضي','اول'], ownership_land_share_percent: 7.614,
    unit_components: ['مطبخ'],unit_component_counts:[{component:'مغاسل',quantity:2},{component:'درج',quantity:1}],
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
      model.schema.sections.filter((section: any) => ['Land, titles and buildings','Permits and certificates','Subdivision identity','Registered areas and ownership','Unit levels','Layout'].includes(section.label_en))
        .map((section: any) => <section key={section.id} className="card p-4 space-y-3">
          <h2>{language === 'ar' ? section.label_ar : section.label_en}</h2>
          {section.fields.filter((field:any)=>section.label_en!=='Layout'||['unit_components','unit_component_counts'].includes(field.name)).map((field: any) => <DynamicField key={field.id} field={field} value={data[field.name]} recordData={data} modelId={model.id}
            onPatch={patch=>setData(current=>({...current,...patch}))}
            onChange={value => setData(current => ({...current,[field.name]:value}))}/>)}</section>)}
    {tab==='unit'&&<><button className="form-input" onClick={async()=>{
      const result=await (await fetch('/.inventory-qa/component-save',{method:'POST',body:JSON.stringify(data.unit_component_counts)})).json();
      if(result.error) setMessage(result.error); else {
        const store=useAppStore.getState();useAppStore.setState({records:{...store.records,[fixture.ids.units]:store.records[fixture.ids.units]!.map(record=>record.id===result.data.id?result.data:record)}});
        setData(current=>({...current,unit_components:result.data.data.unit_components}));setMessage('Saved quantities to synthetic local PostgreSQL');
      }
    }}>Save quantities (local)</button><p role="status">{message}</p></>}
  </div></MemoryRouter>;
}
createRoot(document.getElementById('root')!).render(<App/>);
