import { supabase } from '@/lib/supabase';
export interface InstagramConnection {ready:boolean;connected:boolean;handle:string;accountId?:string;error?:string}
export async function instagramRequest<T>(payload?:Record<string,unknown>):Promise<T> {
  const session=await supabase?.auth.getSession();
  if (!session?.data.session) throw new Error('Sign in to manage Instagram publishing.');
  const response=await fetch('/api/instagram',{method:payload?'POST':'GET',headers:{Authorization:`Bearer ${session.data.session.access_token}`,...(payload?{'Content-Type':'application/json'}:{})},body:payload?JSON.stringify(payload):undefined});
  const result=await response.json();
  if (!response.ok) throw new Error(result.error ?? 'Instagram publishing could not be reached.');
  return result as T;
}
export async function loadInstagram():Promise<InstagramConnection> {
  try {return await instagramRequest<InstagramConnection>();}
  catch(e){return {ready:false,connected:false,handle:'alkhoyool_ar',error:e instanceof Error?e.message:'Instagram connection unavailable'};}
}
