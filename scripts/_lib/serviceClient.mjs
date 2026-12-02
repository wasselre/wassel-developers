import { createClient } from '@supabase/supabase-js';
import { readFileSync } from 'node:fs';
import { deploymentBinding, keyRef } from '../validate-project-env.mjs';

/** Identity-tagged scripts client, restricted to this independent project. */
export function getIndependentServiceClient(url, serviceRoleKey, serviceName) {
  const binding = deploymentBinding();
  if(url !== binding.projectOrigin || !serviceName?.startsWith('scripts:')) throw Error('Invalid independent service client binding');
  // On its own stack (APP_DATA_ORIGIN) the key, not the address, names the company.
  if(url !== `https://${binding.supabaseProjectRef}.supabase.co` && keyRef(serviceRoleKey) !== binding.supabaseProjectRef) throw Error('Invalid independent service client binding: the key names another project');
  return createClient(url,serviceRoleKey,{
    auth:{persistSession:false,autoRefreshToken:false},
    global:{headers:{'x-wassel-service':serviceName,'x-wassel-build':'independent-verification','x-wassel-instance':'local'},
      fetch:(input,init)=>fetch(input,{...init,redirect:'error'})},
  });
}
