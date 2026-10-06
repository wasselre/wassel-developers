import React, {useState} from 'react';
import {createRoot} from 'react-dom/client';
import '../index.css';
import WahaPairingHelp from '../pages/Settings/components/WahaPairingHelp';
if (!import.meta.env.DEV) throw new Error('Local fixture only');
function Preview() {
  const [ar,setAr]=useState(true);const [method,setMethod]=useState<'code'|'qr'>('code');const [code,setCode]=useState<string|null>(null);
  return <div className="min-h-screen p-4 md:p-10 bg-cream" dir={ar?'rtl':'ltr'}><div className="max-w-3xl mx-auto">
    <p className="text-xs mb-6">LOCAL PREVIEW · SYNTHETIC CODE · NO LIVE ACTIONS</p>
    <div className="flex items-center gap-3 mb-6"><img src="/assets/alkhoyool-mark.png" width={48} alt="Alkhoyool"/><h1 className="text-2xl font-bold">{ar?'ربط هاتف واتساب':'Link WhatsApp phone'}</h1><button className="ms-auto border border-sand rounded-xl px-3 py-2" onClick={()=>setAr(!ar)}>العربية / English</button></div>
    <div className="card p-5"><h2 className="font-bold">{ar?'مبيعات الخيول العربية':'Alkhoyool Sales'}</h2><p dir="ltr" className="text-sm mt-2">+966539488231</p><WahaPairingHelp isAr={ar} phone="+966539488231" method={method} code={code} qrUrl={null} busy={false} canRequestCode onMethod={m=>{setMethod(m);setCode(null);}} onRequestCode={()=>setCode('DEMO-CODE')}/></div>
  </div></div>;
}
createRoot(document.getElementById('root')!).render(<React.StrictMode><Preview/></React.StrictMode>);
