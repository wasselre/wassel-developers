import { expect, it } from 'vitest';
import { canAccessPage, applyViewScopeToRecords, getFieldPermission } from '@/lib/permissions';
import type { User, Profile, AppModel, AppRecord, ModelField } from '@/types';
import { visibleCallRecord, readCall } from './callMetrics';

const user={id:'operator',is_active:true,profile_id:'sales',role_assignments:[]}as User;
const field={id:'phone',name:'customer_phone',type:'text'}as ModelField;
const model={id:'calls',schema:{sections:[{fields:[field]}]}}as AppModel;
const row={id:'call',model_id:'calls',data:{customer_phone:'0500000001',maqsam_payload:{caller:'secret'}}}as AppRecord;
it('gates Dashboard independently of the Sales workspace and keeps administrator access',()=>{
  const sales={id:'sales',is_admin:false}as Profile;
  expect(canAccessPage('operator',[user],[sales],'sales_workspace')).toBe(true);
  expect(canAccessPage('operator',[user],[sales],'sw_dashboard')).toBe(false);
  expect(canAccessPage('operator',[user],[{...sales,page_access:{sw_dashboard:true}}],'sw_dashboard')).toBe(true);
  expect(canAccessPage('operator',[user],[{...sales,is_admin:true}],'sw_dashboard')).toBe(true);
});
it('a dashboard page grant does not grant model view or expose hidden fields',()=>{
  const profile={id:'sales',is_admin:false,page_access:{sw_dashboard:true},model_permissions:[]}as Profile;
  expect(applyViewScopeToRecords('operator',[user],[profile],[],model,[row])).toEqual([]);
  const viewer={...profile,model_permissions:[{model_id:'calls',permissions:['view'],field_permissions:{phone:'hidden'}}]}as Profile;
  expect(applyViewScopeToRecords('operator',[user],[viewer],[],model,[row])).toEqual([row]);
  const fields=new Set([field].filter(f=>getFieldPermission('operator',[user],[viewer],'calls',f)!=='hidden').map(f=>f.name));
  expect(readCall(visibleCallRecord(row,fields)).phone).toBeNull();
});
it('restricts dashboard evidence to the existing record view scope',()=>{
  const mine={...row,id:'mine',created_by_user_id:'operator'};
  const other={...row,id:'other',created_by_user_id:'other'};
  const scoped={id:'sales',is_admin:false,model_permissions:[{model_id:'calls',permissions:['view'],view_scope:{mode:'filtered',conditions:[{id:'owner',field:{kind:'created_by'},operator:'equals',source:{kind:'current_user'}}]}}]}as Profile;
  expect(applyViewScopeToRecords('operator',[user],[scoped],[],model,[mine,other,row])).toEqual([mine]);
});
