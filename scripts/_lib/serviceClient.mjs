import { createClient } from '@supabase/supabase-js';
import { readFileSync } from 'node:fs';

/** Identity-tagged scripts client, restricted to this independent project. */
export function getIndependentServiceClient(url, serviceRoleKey, serviceName) {
  const binding=JSON.parse(readFileSync(new URL('../../config/isolation.json',import.meta.url),'utf8'));
  if(url !== `https://${binding.supabaseProjectRef}.supabase.co` || !serviceName?.startsWith('scripts:')) throw Error('Invalid independent service client binding');
  return createClient(url,serviceRoleKey,{
    auth:{persistSession:false,autoRefreshToken:false},
    global:{headers:{'x-wassel-service':serviceName,'x-wassel-build':'independent-verification','x-wassel-instance':'local'},
      fetch:(input,init)=>fetch(input,{...init,redirect:'error'})},
  });
}
