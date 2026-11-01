import React from 'react';
import { createRoot } from 'react-dom/client';
import '../index.css';
import WhatsAppSetupPanel, { type SetupServices } from '../pages/Settings/components/WhatsAppSetupPanel';
import { useAppStore } from '../stores/appStore';
import type { WhatsAppDraft } from '../lib/whatsappSetup/config';
import { useAccessStore } from '../lib/access/useAccess';
import type { MyAccess } from '../lib/access/types';
if (!import.meta.env.DEV) throw new Error('This WhatsApp fixture is development-only.');
useAppStore.setState({language:'ar'});
// The fixture holds every permission, so the whole line flow can be tried.
useAccessStore.setState({ status: 'ready', me: { is_owner: true, workspaces: [] } as unknown as MyAccess });
let rows: WhatsAppDraft[] = [];
const keep=(saved:WhatsAppDraft)=>{rows=[...rows.filter(r=>r.session_name!==saved.session_name),saved];return saved;};
const services: SetupServices = { load: async()=>rows, save:async draft=>keep({...draft,version:draft.version+1,pairing_enabled:false}),
  setPairing:async(draft,enabled)=>keep({...draft,version:draft.version+1,pairing_enabled:enabled,inbound_enabled:false}),
  activate:async session=>keep({...rows.find(r=>r.session_name===session)!,inbound_enabled:true}) };
function Preview() {
  const ar=useAppStore(s=>s.language==='ar');
  return <div className="min-h-screen p-4 md:p-10" style={{background:'#fcf9f4'}}><div className="max-w-5xl mx-auto"><p className="mb-3 text-xs">LOCAL PREVIEW · SYNTHETIC DATA · NO LIVE ACTIONS</p><div className="flex gap-4 items-center mb-6"><img src="/assets/app-mark.png" alt="Alkhoyool" width={52}/><h1 className="text-2xl font-bold">{ar?'إعدادات واتساب':'WhatsApp Settings'}</h1><button className="rounded-xl border border-sand px-3 py-2 ms-auto" onClick={()=>useAppStore.setState({language:ar?'en':'ar'})}>العربية / English</button></div><WhatsAppSetupPanel services={services}/></div></div>;
}
createRoot(document.getElementById('root')!).render(<React.StrictMode><Preview/></React.StrictMode>);
