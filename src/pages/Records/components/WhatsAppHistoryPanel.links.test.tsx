import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
const { admin } = vi.hoisted(()=>({admin:{value:true}}));
vi.mock('@/hooks/usePermission',()=>({useIsAdmin:()=>admin.value}));
vi.mock('@/stores/appStore',()=>({useAppStore:(selector: (s:object)=>unknown)=>selector({language:'en',models:[],records:{},chatMessages:{},waDevices:[]})}));
vi.mock('@/pages/Clients/components/ClientUnifiedHistory',()=>({default:({clientId}:{clientId:string})=><div data-client={clientId}>Scoped unified history</div>}));
import WhatsAppHistoryPanel from './WhatsAppHistoryPanel';
describe('Client profile WhatsApp sources',()=>{
  it('administrator sees the client-scoped unified view and both number tabs',()=>{
    admin.value=true;
    const html=renderToStaticMarkup(<WhatsAppHistoryPanel clientId="client-A" />);
    expect(html).toContain('Current number'); expect(html).toContain('Unified number');
    expect(html).toContain('data-client="client-A"'); expect(html).toContain('Scoped unified history');
  });
  it('ordinary users retain the native panel without opening an admin history reader',()=>{
    admin.value=false;
    const html=renderToStaticMarkup(<WhatsAppHistoryPanel clientId="client-B" />);
    expect(html).not.toContain('Scoped unified history'); expect(html).not.toContain('Unified number');
  });
});
