/** Adverse request contracts, in memory only. Create deduplicates actor/key; note append has no retry contract. */
import type {LegalApi,LegalRequestDetail} from '@/lib/legal/api';
export function requestFixture(api:LegalApi,o:{fail:string},calls:Array<{name:string;args:unknown[]}>){
 const created=new Map<string,LegalRequestDetail>(),questions=new Map<string,string>(),uploadNames=new Map<string,string>();let lost=false,denied=false,attachOnce=false;
 const log=(name:string,args:unknown[])=>calls.push({name,args:structuredClone(args)});
 return {...api,request:async(id:string)=>{log('request',[id]);if(denied)throw new Error('not_found: request');const row=await api.request(id);return {...row,question:questions.get(id)??row.question,files:row.files.map(file=>({...file,name:uploadNames.get(file.file_id)??file.name}))};},
 submitRequest:async(fields,key)=>{log('submitRequest',[fields,key]);await new Promise(resolve=>setTimeout(resolve,120));if(created.has(key))return structuredClone(created.get(key)!);if(!key||key.length<8||key.length>80)throw new Error('request_key_required');if(String(fields.subject??'').trim().length<3)throw new Error('subject_required');if(String(fields.question??'').trim().length<3)throw new Error('question_required');
 const row=await api.submitRequest(fields,key);questions.set(row.id,String(fields.question));const result={...row,question:String(fields.question)};created.set(key,result);if(o.fail==='request-lost-create'&&!lost){lost=true;throw new Error('SIMULATED missing request create reply');}return structuredClone(result);},
 addNote:async(entity,id,body)=>{log('addNote',[entity,id,body]);if(o.fail==='request-note-denied'){denied=true;throw new Error('permission_required: legal.review');}const note=await api.addNote(entity,id,body);if(o.fail==='request-lost-note'&&!lost){lost=true;throw new Error('SIMULATED missing request note reply');}return note;},
 attach:async(entity,id,file,sha,note)=>{log('attach',[entity,id,file,sha,note]);if(o.fail==='request-refused-attach'&&!attachOnce){attachOnce=true;throw new Error('file_required');}if(o.fail==='request-unknown-attach-absent')throw new Error('SIMULATED request attachment outcome unobservable');const value=await api.attach(entity,id,file,sha,note);if(o.fail==='request-lost-attach'&&!lost){lost=true;throw new Error('SIMULATED missing request attachment reply');}return {...value,name:uploadNames.get(value.file_id)??value.name};},
 upload:async(file)=>{const value=await api.upload(file);uploadNames.set(value.id,file.name);return value;},
 } satisfies LegalApi;
}
