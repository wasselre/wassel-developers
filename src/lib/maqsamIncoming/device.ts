import {supabase} from '@/lib/supabase';
import {appLocalStorage} from '@/lib/isolation/storage';
import {isStandalone,registerServiceWorker} from '@/lib/push/client';
import {deviceRequest,incomingPreview} from './client';
export type DeviceState='needs-install'|'unsupported'|'denied'|'default'|'granted';
export function deviceState():DeviceState{
 if(/iphone|ipad|ipod/i.test(navigator.userAgent)&&!isStandalone())return 'needs-install';
 if(!('Notification' in window)||!('PushManager' in window)||!('serviceWorker' in navigator))return 'unsupported';
 return Notification.permission;
}
const bytes=(key:string)=>Uint8Array.from(atob(key.replace(/-/g,'+').replace(/_/g,'/').padEnd(Math.ceil(key.length/4)*4,'=')),c=>c.charCodeAt(0));
let publicKey='';
export async function prepareDevice(){const status=await deviceRequest('device-status');publicKey=typeof status.publicKey==='string'?status.publicKey:'';return status.configured===true&&!!publicKey;}
async function registerDevice(){
 if(incomingPreview())return;
 const state=deviceState();if(!['default','granted'].includes(state))throw new Error(state==='needs-install'?'Add the app to your Home Screen and open it there first':'Allow notifications in your phone settings');
 if(!publicKey)throw new Error('Phone notifications are not configured yet');
 const registered=await registerServiceWorker();if(!registered||!supabase)throw new Error('Device registration unavailable');
 const registration=await navigator.serviceWorker.ready;
 const existing=await registration.pushManager.getSubscription();
 if(existing?.options.applicationServerKey){const actual=new Uint8Array(existing.options.applicationServerKey),expected=bytes(publicKey);if(actual.length!==expected.length||actual.some((b,i)=>b!==expected[i]))throw new Error('This device uses a different notification key; repair its notification setup first');}
 const sub=existing??await registration.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:bytes(publicKey)});
 const value=sub.toJSON();if(!value.endpoint||!value.keys?.p256dh||!value.keys.auth)throw new Error('Device subscription incomplete');
 const {error}=await supabase.rpc('alk_maqsam_incoming_subscribe',{p_endpoint:value.endpoint,p_p256dh:value.keys.p256dh,p_auth:value.keys.auth});if(error)throw new Error('Could not register this device for calls');
 const {data:{session}}=await supabase.auth.getSession();if(session)appLocalStorage.setItem('maqsam-call-push-auth',session.user.id);
}
export async function enableDevice(){
 if(incomingPreview())return;
 if(!['default','granted'].includes(deviceState()))throw new Error('Open the installed app and allow notifications in phone settings');
 // Permission prompt starts immediately inside the button gesture.
 if(await Notification.requestPermission()!=='granted')throw new Error('Notification permission was not granted');
 await registerDevice();
}
export async function healDevice(){
 if(incomingPreview()||!supabase||deviceState()!=='granted')return;
 const {data:{session}}=await supabase.auth.getSession();if(!session||appLocalStorage.getItem('maqsam-call-push-auth')!==session.user.id)return;
 if(await prepareDevice())await registerDevice();
}
export async function testDevice(){
 if(incomingPreview())return deviceRequest('test');
 const registration=await navigator.serviceWorker.getRegistration('/');const sub=await registration?.pushManager.getSubscription();if(!sub)throw new Error('Enable notifications on this device first');
 return deviceRequest('test',sub.endpoint);
}
