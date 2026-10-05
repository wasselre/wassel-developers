import React from 'react';
import {createRoot} from 'react-dom/client';
import {MemoryRouter,Routes,Route} from 'react-router-dom';
import '../../src/index.css';
import i18n from '../../src/lib/i18n';
import {useAppStore} from '../../src/stores/appStore';
import InventoryHome from '../../src/pages/ProjectsInventory/InventoryHome';
const fixture=await (await fetch('/.inventory-qa/bootstrap')).json();
await i18n.changeLanguage('en');
const records=Object.groupBy(fixture.records,(r:any)=>r.model_id);
useAppStore.setState({models:fixture.models,records,users:fixture.users,roles:[],profiles:[{id:'ed8349bc-e083-46cb-9bcb-34727fb7fb78',label_ar:'QA',label_en:'QA',model_permissions:[],is_admin:true,is_system:true}],currentUserId:fixture.ids.user,language:'en',previewProfileId:null});
function App(){const lang=useAppStore(s=>s.language);return <><aside className="bg-amber-100 px-6 py-2 text-xs flex justify-between">LOCAL QA · Synthetic records · No remote connections<button onClick={()=>{const next=lang==='en'?'ar':'en';useAppStore.setState({language:next});void i18n.changeLanguage(next);}}>{lang==='en'?'العربية':'English'}</button></aside><MemoryRouter initialEntries={['/projects-inventory/overview']}><Routes><Route path="/projects-inventory/:section" element={<InventoryHome/>}/><Route path="*" element={<p>Fixture route only</p>}/></Routes></MemoryRouter></>;}
createRoot(document.getElementById('root')!).render(<React.StrictMode><App/></React.StrictMode>);
