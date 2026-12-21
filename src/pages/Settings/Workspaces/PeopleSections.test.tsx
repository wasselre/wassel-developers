import type {ReactNode} from 'react';
import {MemoryRouter} from 'react-router-dom';
import WorkspacesSettings from './WorkspacesSettings';
import {loadWorkspaceConfig,saveWorkspace} from '@/lib/access/client';
import {act,create,type ReactTestRenderer,type ReactTestInstance} from 'react-test-renderer';
import {beforeEach,afterEach,it,expect,vi} from 'vitest';
import type {WorkspaceConfig,MyAccess} from '@/lib/access/types';
import {useAppStore} from '@/stores/appStore';
import {useAccessStore} from '@/lib/access/useAccess';
import {ConfirmAction} from '@/components/ui/standard/ConfirmAction';
import {TextField,Tick} from '@/components/ui/standard/Field';
import {WsSelect} from './WorkspaceStandard';
import Members from './MembersSection';
import Teams from './TeamsSection';
import Roles from './RolesSection';
vi.mock('@/lib/access/client',()=>({loadWorkspaceConfig:vi.fn(),saveWorkspace:vi.fn()}));
vi.mock('../components/SettingsSections',()=>({default:({sections}:{sections:Array<{id:string;render:()=>ReactNode}>})=><div>{sections.map(section=><div key={section.id}>{section.render()}</div>)}</div>}));
vi.mock('@/components/ui/standard/Overlay',async original=>({...await original<typeof import('@/components/ui/standard/Overlay')>(),Overlay:({open,children,primary}:{open:boolean;children:ReactNode;primary?:{label:string;className?:string;onClick:()=>unknown}})=>open?<div>{children}{primary&&<button className={primary.className} onClick={()=>primary.onClick()}>{primary.label}</button>}</div>:null}));
vi.mock('./roleLinks',()=>({useRoleLinks:()=>({follows:[],followed_by:[]}),FollowsLine:()=>null,FollowedByLine:()=>null}));
vi.mock('./SchedulePanels',()=>({MemberSchedulePanel:()=>null,RoleSchedulePanel:()=>null}));
vi.mock('./SalesRoutingPanels',()=>({MemberRoutingPanel:()=>null}));
vi.mock('@/lib/modules/useModules',()=>({useModules:()=>({modules:[]})}));
vi.mock('@/lib/modules/state',()=>({filterRoleCatalog:(rows:unknown)=>rows}));
let renderer:ReactTestRenderer|null=null;
const config=()=>({workspace:{id:'ws-people',kind:'marketing',name_en:'Marketing',name_ar:'التسويق',default_role_id:'role-base'},is_owner:true,
 my_permissions:{'workspace.members.manage':'all','workspace.roles.manage':'all','workspace.teams.manage':'all'},
 roles:[{id:'role-base',name_en:'Base role',name_ar:'دور أساسي',description:null,permissions:[{key:'clients.view',scope:'own'}],member_count:1}],
 teams:[{id:'team-test',name_en:'TEST team',name_ar:'فريق تجريبي',leader_user_id:'person-test'}],
 members:[{id:'member-test',user_id:'person-test',status:'active',team_id:'team-test',name_en:'TEST person',name_ar:'شخص تجريبي',email:'person@example.invalid',is_active:true,role_ids:[]}],
 directory:[{id:'person-test',name_en:'TEST person',name_ar:'شخص تجريبي',email:'person@example.invalid'},{id:'candidate-test',name_en:'Candidate',name_ar:'مرشح',email:'candidate@example.invalid'}],
 catalog:[{key:'clients.view',workspace_kind:'marketing',label_en:'View clients',label_ar:'عرض العملاء',scoped:true,external:false}],
} as unknown as WorkspaceConfig);
beforeEach(()=>{vi.stubGlobal('window',{...globalThis,matchMedia:()=>({matches:false,addEventListener(){},removeEventListener(){}})});useAppStore.setState({authUid:null});useAppStore.setState({authUid:'actor-test',currentUserId:'actor-test',language:'en'});useAccessStore.setState({me:{user_id:'actor-test',is_owner:true,workspaces:[],kinds:[],model_grants:[]} as MyAccess,status:'ready'});});
afterEach(()=>{if(renderer)act(()=>renderer!.unmount());renderer=null;vi.unstubAllGlobals();});
const text=(node:ReactTestInstance):string=>node.children.map(child=>typeof child==='string'?child:text(child)).join('');
const click=async(node:ReactTestInstance)=>{await act(async()=>{await node.props.onClick({preventDefault(){}});});};
const button=(name:string)=>renderer!.root.findAllByType('button').find(node=>node.props['aria-label']===name||text(node)===name)!;
const mount=async(Component:typeof Members,save=vi.fn().mockResolvedValue(true),value=config())=>{await act(async()=>{renderer=create(<Component config={value} save={save} busy={false}/>);});return save;};

it.each([['member',Members,'Remove from workspace','TEST person','member_remove',{user_id:'person-test'}],['team',Teams,'Delete team','TEST team','team_delete',{id:'team-test'}],['role',Roles,'Delete','Base role','role_delete',{id:'role-base'}]] as const)('keeps %s confirmation and typed name after refusal; sends only original identity on explicit retry',async(_,Component,label,name,action,payload)=>{
 const save=await mount(Component,vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true));await click(button(label));expect(save).not.toHaveBeenCalled();
 const question=()=>renderer!.root.findAllByType(ConfirmAction).find(node=>node.props.open)!;
 act(()=>question().findByType('input').props.onChange({target:{value:name}}));await click(question().findByProps({className:'standard-confirm__action'}));
 expect(save).toHaveBeenLastCalledWith(action,payload);expect(question().findByType('input').props.value).toBe(name);expect(question().findByProps({className:'standard-failure-banner'}).props.role).toBe('alert');
 await click(question().findByProps({className:'standard-confirm__action'}));expect(save).toHaveBeenCalledTimes(2);expect(question()).toBeUndefined();
});

it('preserves original member add/team patch and locks the implicit default role',async()=>{
 const save=await mount(Members);const root=renderer!.root;
 expect(root.findByType(Tick).props.checked).toBe(true);expect(root.findByType(Tick).props.disabled).toBe(true);
 act(()=>root.findAllByType(WsSelect).find(node=>node.props.label==='Add member')!.props.onChange({target:{value:'candidate-test'}}));await click(button('Add'));
 expect(save).toHaveBeenLastCalledWith('member_save',{user_id:'candidate-test',role_ids:[],team_id:null,status:'active'});
 await act(async()=>{await root.findAllByType(WsSelect).find(node=>node.props.label==='Team — TEST person')!.props.onChange({target:{value:''}});});
 expect(save).toHaveBeenLastCalledWith('member_save',{user_id:'person-test',role_ids:[],team_id:null,status:'active'});
});

it('keeps team draft on section return, clears it across actor A/B/A, and never saves restoration',async()=>{
 const save=await mount(Teams);act(()=>renderer!.root.findAllByType(TextField).find(node=>node.props.label==='Name (English)')!.props.onChange('Unsaved TEST team'));
 act(()=>renderer!.unmount());renderer=null;await mount(Teams,save);expect(renderer!.root.findAllByType(TextField).find(node=>node.props.label==='Name (English)')!.props.value).toBe('Unsaved TEST team');expect(save).not.toHaveBeenCalled();
 act(()=>renderer!.unmount());renderer=null;useAppStore.setState({authUid:'other-actor',currentUserId:'other-actor'});useAppStore.setState({authUid:'actor-test',currentUserId:'actor-test'});
 await mount(Teams,save);expect(renderer!.root.findAllByType(TextField).find(node=>node.props.label==='Name (English)')!.props.value).toBe('');expect(save).not.toHaveBeenCalled();
});

it('preserves role_save names, null description and exact permission scopes',async()=>{
 const save=await mount(Roles);act(()=>renderer!.root.findAllByType(TextField).find(node=>node.props.label==='Name (English)')!.props.onChange(' Revised role '));await click(button('Save role'));
 expect(save).toHaveBeenCalledWith('role_save',{id:'role-base',name_en:'Revised role',name_ar:'دور أساسي',description:null,permissions:[{key:'clients.view',scope:'own'}]});
});

it('clears an acknowledged new-role draft and keeps the new form when the refreshed list grows',async()=>{
 const save=await mount(Roles);await click(button('New role'));
 act(()=>renderer!.root.findAllByType(TextField).find(node=>node.props.label==='Name (English)')!.props.onChange('New TEST role'));
 await click(button('Save role'));
 expect(renderer!.root.findAllByType(TextField).find(node=>node.props.label==='Name (English)')!.props.value).toBe('');
 const refreshed=config();refreshed.roles.push({...refreshed.roles[0]!,id:'role-created',name_en:'New TEST role'});
 await act(async()=>{renderer!.update(<Roles config={refreshed} save={save} busy={false}/>);});
 expect(renderer!.root.findAllByType(TextField).find(node=>node.props.label==='Name (English)')!.props.value).toBe('');
 expect(renderer!.root.findAllByType('button').some(node=>node.props['aria-label']==='Delete')).toBe(false);
 expect(save).toHaveBeenCalledTimes(1);
});

it('retains an Add choice across unrelated membership changes and refuses a departed candidate',async()=>{
 const save=await mount(Members);const choice=()=>renderer!.root.findAllByType(WsSelect).find(node=>node.props.label==='Add member')!;
 act(()=>choice().props.onChange({target:{value:'candidate-test'}}));
 const changed=config();changed.members[0]!.team_id=null;
 await act(async()=>{renderer!.update(<Members config={changed} save={save} busy={false}/>);});expect(choice().props.value).toBe('candidate-test');
 changed.directory=changed.directory.filter(person=>person.id!=='candidate-test');
 await act(async()=>{renderer!.update(<Members config={{...changed}} save={save} busy={false}/>);});
 expect(button('Add').props.disabled).toBe(true);expect(save).not.toHaveBeenCalled();
});

it('retains new-team names when another team changes',async()=>{
 const save=await mount(Teams);const field=()=>renderer!.root.findAllByType(TextField).find(node=>node.props.label==='Name (English)')!;
 act(()=>field().props.onChange('Unsaved new team'));const changed=config();changed.teams[0]!.leader_user_id=null;
 await act(async()=>{renderer!.update(<Teams config={changed} save={save} busy={false}/>);});expect(field().props.value).toBe('Unsaved new team');expect(save).not.toHaveBeenCalled();
});


it.each([['member',Members,'Remove from workspace','TEST person'],['team',Teams,'Delete team','TEST team'],['role',Roles,'Delete','Base role']] as const)('retires %s destructive intent and stale callback across actor/access/workspace lifetimes',async(_,Component,label,name)=>{
 const save=await mount(Component);let value=config();
 const question=()=>renderer!.root.findByType(ConfirmAction);
 for(const transition of ['actor','actor-away-back','access','workspace']) {
  await click(button(label));act(()=>question().findByType('input').props.onChange({target:{value:name}}));
  const oldConfirm=question().props.onConfirm;
  await act(async()=>{
   if(transition==='workspace') { value={...value,workspace:{...value.workspace,id:'other-workspace'}};renderer!.update(<Component config={value} save={save} busy={false}/>); }
   else if(transition==='access') useAccessStore.setState({me:{...useAccessStore.getState().me!,is_owner:false}});
   else {
    const before=useAppStore.getState();useAppStore.setState({authUid:'other-'+before.authUid,currentUserId:'other-'+before.currentUserId});
    if(transition==='actor-away-back')useAppStore.setState({authUid:before.authUid,currentUserId:before.currentUserId});
   }
  });
  expect(question().props.open).toBe(false);
  await expect(oldConfirm()).rejects.toThrow();expect(save).not.toHaveBeenCalled();
  await click(button(label));expect(question().findByType('input').props.value).toBe('');
  await act(async()=>{question().props.onClose();});
 }
});

it('retires a mounted team draft across an A/B/A transition in one render turn',async()=>{
 const save=await mount(Teams);const field=()=>renderer!.root.findAllByType(TextField).find(node=>node.props.label==='Name (English)')!;
 act(()=>field().props.onChange('PRIVATE OLD TEAM'));
 act(()=>{useAppStore.setState({authUid:'other-actor',currentUserId:'other-actor'});useAppStore.setState({authUid:'actor-test',currentUserId:'actor-test'});});
 expect(field().props.value).toBe('');expect(save).not.toHaveBeenCalled();
});


function configureActor(id:string) {
 useAppStore.setState({authUid:id,currentUserId:id});
 useAccessStore.setState({me:{user_id:id,is_owner:true,workspaces:[{id:'ws-people',kind:'marketing',can_configure:true,name_en:'Marketing',name_ar:'التسويق',permissions:{}}],kinds:[],model_grants:[]} as unknown as MyAccess,status:'ready',load:vi.fn().mockResolvedValue(undefined)});
}
const mountWorkspace=async()=>{await act(async()=>{renderer=create(<MemoryRouter initialEntries={['/settings/workspaces?workspace=marketing&group=people']}><WorkspacesSettings/></MemoryRouter>);});};

it('loads fresh settings for the current authority and discards the old actor read',async()=>{
 let resolveOld!:(value:WorkspaceConfig)=>void;
 vi.mocked(loadWorkspaceConfig).mockReset().mockImplementationOnce(()=>new Promise(resolve=>{resolveOld=resolve;}));
 const current=config();current.teams[0]!.name_en='B fresh team';vi.mocked(loadWorkspaceConfig).mockResolvedValue(current);
 configureActor('actor-test');await mountWorkspace();
 await act(async()=>{configureActor('actor-b');});
 expect(renderer!.root.findByType(Teams).props.config.teams[0].name_en).toBe('B fresh team');
 await act(async()=>{resolveOld(config());});
 expect(renderer!.root.findByType(Teams).props.config.teams[0].name_en).toBe('B fresh team');
});

it('suppresses late settings ACK and refuses a retained callback after same-turn A/B/A',async()=>{
 vi.mocked(loadWorkspaceConfig).mockReset().mockResolvedValue(config());vi.mocked(saveWorkspace).mockReset();
 configureActor('actor-test');await mountWorkspace();
 const staleSave=renderer!.root.findByType(Teams).props.save;let resolveOld!:(value:WorkspaceConfig)=>void;
 vi.mocked(saveWorkspace).mockImplementationOnce(()=>new Promise(resolve=>{resolveOld=resolve;}));
 let pending!:Promise<boolean>;await act(async()=>{pending=staleSave('team_save',{id:'team-test',name_en:'OLD ACK'});});
 await act(async()=>{configureActor('actor-b');configureActor('actor-test');});
 const old=config();old.teams[0]!.name_en='OLD ACK';await act(async()=>{resolveOld(old);await pending;});
 expect(await pending).toBe(false);expect(renderer!.root.findByType(Teams).props.config.teams[0].name_en).toBe('TEST team');
 expect(renderer!.root.findAllByProps({role:'status'}).filter(node=>text(node)==='Saved.')).toHaveLength(0);
 expect(await staleSave('team_delete',{id:'team-test'})).toBe(false);expect(saveWorkspace).toHaveBeenCalledTimes(1);
 expect(loadWorkspaceConfig).toHaveBeenCalledTimes(2);
});


it('retires a settings save callback when its mounted workspace is left',async()=>{
 vi.mocked(loadWorkspaceConfig).mockReset().mockResolvedValue(config());vi.mocked(saveWorkspace).mockReset();
 configureActor('actor-test');await mountWorkspace();const oldSave=renderer!.root.findByType(Teams).props.save;
 act(()=>renderer!.unmount());renderer=null;
 expect(await oldSave('team_delete',{id:'team-test'})).toBe(false);expect(saveWorkspace).not.toHaveBeenCalled();
});
