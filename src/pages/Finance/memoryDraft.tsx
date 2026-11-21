/** Private Finance form entries stay in this tab's memory, separated by actor and live permission scope. */
import {createContext,useContext,useRef,useState,type ReactNode,type SetStateAction} from 'react';
import {useAppStore} from '@/stores/appStore';
import {useAccessStore} from '@/lib/access/useAccess';
type Store=Map<string,unknown>;
const Context=createContext<Store|null>(null);
let active:{scope:string;store:Store}|null=null;
// Observe identity/grant transitions even while this workspace is unmounted. Switching back must not resurrect a prior draft.
function forgetPrivateEntries(){active?.store.clear();active=null;}
function accessIdentity(me:ReturnType<typeof useAccessStore.getState>['me']){return JSON.stringify([me?.user_id,me?.is_owner,me?.model_grants,me?.workspaces.map(workspace=>[workspace.id,workspace.kind,workspace.member,workspace.permissions])]);}
useAppStore.subscribe((state,previous)=>{if(state.currentUserId!==previous.currentUserId||state.authUid!==previous.authUid)forgetPrivateEntries();});
useAccessStore.subscribe((state,previous)=>{if(state.me!==previous.me&&accessIdentity(state.me)!==accessIdentity(previous.me))forgetPrivateEntries();});

export function FinanceMemoryBoundary({scope,children}:{scope:string;children:ReactNode}){
 const identity=`${typeof location==='undefined'?'preview':location.origin}:${scope}`;
 if(active?.scope!==identity)active={scope:identity,store:new Map()};
 return <Context.Provider value={active.store}>{children}</Context.Provider>;
}
export function useFinanceMemoryDraft<T>(key:string,initial:()=>T){
 const store=useContext(Context),fresh=useRef(initial);fresh.current=initial;
 const load=()=>store?.has(key)?store.get(key) as T:fresh.current();
 const [state,setState]=useState(()=>({key,store,value:load()}));
 const value=state.key===key&&state.store===store?state.value:load();if(state.key!==key||state.store!==store)setState({key,store,value});
 const latest=useRef({key,value,store});latest.current={key,value,store};
 const set=(next:SetStateAction<T>)=>{const current=latest.current,value=typeof next==='function'?(next as (value:T)=>T)(current.value):next;latest.current={...current,value};current.store?.set(current.key,value);setState({key:current.key,store:current.store,value});};
 const clear=()=>{latest.current.store?.delete(latest.current.key);const value=fresh.current();latest.current={...latest.current,value};setState({key:latest.current.key,store:latest.current.store,value});};
 return [value,set,clear] as const;
}
export function useFinanceMemoryCell<T>(key:string,initial:()=>T):{current:T}{
 const store=useContext(Context),local=useRef<{key:string;store:Store|null;cell:{current:T}}|null>(null);
 if(local.current?.key!==key||local.current.store!==store){let cell=store?.get(key) as {current:T}|undefined;if(!cell){cell={current:initial()};store?.set(key,cell);}local.current={key,store,cell};}
 return local.current.cell;
}
