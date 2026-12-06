/**
 * Addresses for records opened over a place (places, owner decision 2026-12-06, docs/property-management.md «Places»).
 * Kept apart from places.tsx so the moved pages can open a place's record without importing the host that renders them.
 */
import {useEffect,useRef} from 'react';
import {useNavigate} from 'react-router-dom';

/**
 * The current address (as the page shows it, including list state written without the router) with `drop` removed and
 * `set` applied. A new record opened over the place starts its own return (`returnTo` dropped); a record that replaces
 * the one showing (a saved draft becoming its record) keeps the return address it had (`keepReturn`).
 */
export function withExtras(drop:readonly string[],set:Record<string,string>,keepReturn=false):string{
 const params=new URLSearchParams(window.location.search);
 for(const name of drop)params.delete(name);
 if(!keepReturn)params.delete('returnTo');
 for(const [name,value] of Object.entries(set))params.set(name,value);
 const query=params.toString();
 return window.location.pathname+(query?'?'+query:'')+window.location.hash;
}

/** A record opened over a place changed something: the place's own cards read again (Today's agreements and requests). */
const PLACE_CHANGE='pm-place-change';
export function notifyPlaceChange(){window.dispatchEvent(new Event(PLACE_CHANGE));}
export function usePlaceChange(reload:()=>void){
 const latest=useRef(reload);latest.current=reload;
 useEffect(()=>{const listen=()=>latest.current();window.addEventListener(PLACE_CHANGE,listen);return()=>window.removeEventListener(PLACE_CHANGE,listen);},[]);
}

/**
 * Opens a record over the current place: the address gains `name`, and the page it came from is the return address,
 * so Close and Back return to it (owner rule 14).
 */
export function usePlaceOpen():(name:string,value:string,state?:Record<string,unknown>)=>void{
 const navigate=useNavigate();
 // `state` rides along with the return address, e.g. `agreementStart` for «اتفاقية جديدة» opened from a building or unit.
 return (name,value,state)=>{const from=window.location.pathname+window.location.search;navigate(withExtras([],{[name]:value}),{state:{...state,from}});};
}
