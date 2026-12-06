/**
 * Close and Back return to the record the person came from (owner acceptance, 6 Dec 2026).
 * The opening link passes `state: { from }` (router links) or `?returnTo=` (plain list links, which reload the page and
 * lose router state). Closing goes back one step when the previous page is that address, else opens it; with neither,
 * the page keeps its own close.
 */
import {useLocation,useNavigate} from 'react-router-dom';
import {isSafeReturnPath,previousPageFor,readReturnAddress,withReturnTo} from '@/lib/navigation/returnOrigin';

/** The address the opening link asked to return to, if it is one of this app's own paths. */
export function returnAddress(search:string,state:unknown):string|null{
 const from=(state as {from?:unknown}|null)?.from;
 return isSafeReturnPath(from)?from:readReturnAddress(search,state);
}

/** A close that honours the return address, falling back to `fallback` (today's behaviour) without one. */
export function useReturnClose(fallback:()=>void):()=>void{
 const location=useLocation(),navigate=useNavigate(),here=location.pathname+location.search,from=returnAddress(location.search,location.state);
 return ()=>{
  if(!from||from===here){fallback();return;}
  if(previousPageFor(location.pathname,location.search)===from)navigate(-1);
  else navigate(from);
 };
}

/** The state a router link passes so the record it opens can return here. */
export function useFromState():{from:string}{
 const location=useLocation();
 return {from:location.pathname+location.search};
}

/** A plain list link (DataList `getHref`, row action `href`) that carries this page as its return address. */
export function useReturnHref():(href:string)=>string{
 const location=useLocation(),here=location.pathname+location.search;
 return href=>href?withReturnTo(href,here):href;
}
