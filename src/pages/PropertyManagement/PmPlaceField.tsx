/**
 * A building's place: one box that steps country → region → city → district, the street address, and «Pick on map»
 * (owner brief 6 Dec 2026). The places are the company's reference geography (docs/geography.md: Saudi Arabia and the
 * UAE, copied from Wassel's CRM), read through Property management's own functions (app_pm_places / app_pm_place_at,
 * migration 20261206120000), so a property employee needs no Projects & Inventory key.
 *
 * The map is MapLibre over Esri's basemap in Wassel's colours, as in Wassel's CRM (src/lib/map). A tap or a dragged pin
 * saves the latitude and longitude (6 decimals, numeric(9,6) on app_pm_buildings) and fills the place from the district
 * outline under the pin, so no paid address lookup is used. Searching finds the company's districts, cities, roads and
 * landmarks; picking one moves the pin there, so the search alone can place it if the map cannot load.
 */
import {useContext,useEffect,useRef,useState} from 'react';
import type {Map as MapLibreMap,Marker as MapLibreMarker} from '@/lib/map/maplibre';
import {ChevronDown,ChevronLeft,ChevronRight,Landmark,MapPin,MapPinned,Route,Search,X} from 'lucide-react';
import {PmApiContext,type Row} from '@/lib/propertyManagement/api';
import {DEFAULT_MAP_CENTER} from '@/lib/locationUtils';
import {Button,IconButton} from '@/components/ui/standard/Button';
import {RevealedFailureBanner} from '@/components/ui/standard/FailureBanner';
import {TextField} from '@/components/ui/standard/Field';
import {Overlay} from '@/components/ui/standard/Overlay';
import {PickerPanel,PickerTrigger} from '@/components/ui/standard/PickerPanel';
import {normalizeArabicSearch} from '@/components/ui/standard/search';
import {text,usePmLoad} from './parts';
import {usePmText} from './standardPm';
import './PmPlaceField.css';

export type PlaceLevel='country'|'region'|'city'|'district';
const LEVELS:PlaceLevel[]=['country','region','city','district'];
const LEVEL_WORDS:Record<PlaceLevel,[string,string]>={country:['الدولة','Country'],region:['المنطقة','Region'],city:['المدينة','City'],district:['الحي','District']};
export interface PlaceDraft{country_id:string;country_ar:string;country_en:string;region_id:string;region_ar:string;region_en:string;city_id:string;city_ar:string;city_en:string;district_id:string;district_ar:string;district_en:string;latitude:string;longitude:string}
export const blankPlace=():PlaceDraft=>({country_id:'',country_ar:'',country_en:'',region_id:'',region_ar:'',region_en:'',city_id:'',city_ar:'',city_en:'',district_id:'',district_ar:'',district_en:'',latitude:'',longitude:''});
/** A saved request building's place; an older one has only the typed city and district. */
export function placeOf(b:Row):PlaceDraft{
 const p=(b.place??{}) as Row,both=(key:string)=>({[key+'_ar']:text(p[key+'_ar'])||text(b[key]),[key+'_en']:text(p[key+'_en'])||text(b[key])});
 return {...blankPlace(),country_id:text(p.country_id),region_id:text(p.region_id),city_id:text(p.city_id),district_id:text(p.district_id),...both('country'),...both('region'),...both('city'),...both('district'),latitude:text(b.latitude),longitude:text(b.longitude)} as PlaceDraft;
}
/** What a request building sends: the names as the building keeps them (Arabic first), the ids and both spellings, and the pin. */
export function placeBody(p:PlaceDraft):Row{
 const name=(ar:string,en:string)=>(ar||en).trim()||undefined;
 const has=[p.country_id,p.region_id,p.city_id,p.district_id].some(Boolean);
 return {city:name(p.city_ar,p.city_en),district:name(p.district_ar,p.district_en),
  ...(has?{place:Object.fromEntries(Object.entries({country_id:p.country_id,region_id:p.region_id,city_id:p.city_id,district_id:p.district_id,country_ar:p.country_ar,country_en:p.country_en,region_ar:p.region_ar,region_en:p.region_en,city_ar:p.city_ar,city_en:p.city_en,district_ar:p.district_ar,district_en:p.district_en}).filter(([,v])=>v))}:{}),
  ...(p.latitude&&p.longitude?{latitude:p.latitude,longitude:p.longitude}:{})};
}
/** Place names match loosely: Arabic folded as in every picker, and Latin spellings of one name (Yasmin / Al-Yasmeen, Faisaliya / Faisaliyah) treated alike. */
export const loosePlace=(value:string)=>normalizeArabicSearch(value).replace(/(^|\s)al[-\s]+/g,'$1').replace(/['’`-]/g,'').replace(/ee|ii|ie/g,'i').replace(/oo|ou/g,'u').replace(/aa/g,'a').replace(/(a|e)h(\s|$)/g,'a$2').replace(/\s+/g,' ').trim();
const pick=(p:PlaceDraft,level:PlaceLevel,isAr:boolean)=>(isAr?p[`${level}_ar`]||p[`${level}_en`]:p[`${level}_en`]||p[`${level}_ar`]).trim();
/** «حي الملقا، الرياض، منطقة الرياض» — the finest level first. */
export function placeText(p:PlaceDraft,isAr:boolean){return (['district','city','region','country'] as PlaceLevel[]).map(level=>pick(p,level,isAr)).filter(Boolean).join(isAr?'، ':', ');}
const coord=(value:number)=>value.toFixed(6);
/** A place read from app_pm_places / app_pm_place_at, as the draft holds it. */
function fromRow(row:Row):Partial<PlaceDraft>{const out:Partial<PlaceDraft>={};for(const level of LEVELS){const at=(row[level]??null) as Row|null;if(at){Object.assign(out,{[`${level}_id`]:text(at.id),[`${level}_ar`]:text(at.name_ar),[`${level}_en`]:text(at.name_en)});}else Object.assign(out,{[`${level}_id`]:'',[`${level}_ar`]:'',[`${level}_en`]:''});}return out;}

/** The four levels in one box (one cascading field): each step lists only what is under the step before it. */
function PlaceCascade({id,value,onChange,disabled}:{id:string;value:PlaceDraft;onChange:(place:PlaceDraft)=>void;disabled?:boolean}){
 const {t,isAr}=usePmText(),api=useContext(PmApiContext),containerRef=useRef<HTMLDivElement>(null),[open,setOpen]=useState(false),[query,setQuery]=useState(''),[wide,setWide]=useState(''),[jumping,setJumping]=useState(false);
 useEffect(()=>{const timer=window.setTimeout(()=>setWide(query.trim()),250);return()=>window.clearTimeout(timer);},[query]);
 const startLevel=():PlaceLevel=>!value.country_id?'country':!value.region_id?'region':!value.city_id?'city':'district';
 const [level,setLevel]=useState<PlaceLevel>(startLevel);
 const parentOf=(at:PlaceLevel)=>at==='country'?'':at==='region'?value.country_id:at==='city'?value.region_id:value.city_id;
 const read=usePmLoad(client=>open?client.places({level,parent:parentOf(level)||undefined}):Promise.resolve(null),[open,level,parentOf(level)]);
 const rows=((read.data?.rows??[]) as Row[]);
 const needle=loosePlace(query);
 const shown=needle?rows.filter(row=>loosePlace(text(row.name_ar)+' '+text(row.name_en)).includes(needle)):rows;
 // Typing a district or city before the levels above it are picked: search all places and fill the levels from the one chosen.
 const anywhere=usePmLoad(client=>open&&level!=='district'&&wide.length>=2?client.places({search:wide}):Promise.resolve(null),[open,level,wide]);
 const elsewhere=((anywhere.data?.rows??[]) as Row[]).filter(row=>(row.kind==='district'||row.kind==='city')&&row.lat!=null&&!shown.some(own=>text(own.id)===text(row.id)));
 const jump=async(row:Row)=>{
  setJumping(true);
  try{
   const at=await api.placeAt(Number(row.lat),Number(row.lng)),chain={...value,...fromRow(at)} as PlaceDraft;
   if(row.kind==='district')Object.assign(chain,{district_id:text(row.id),district_ar:text(row.name_ar),district_en:text(row.name_en)});
   else Object.assign(chain,{city_id:text(row.id),city_ar:text(row.name_ar),city_en:text(row.name_en),district_id:'',district_ar:'',district_en:''});
   onChange(chain);setQuery('');
   if(row.kind==='district')setOpen(false);else setLevel('district');
  }catch{/* the pick stays open; the person can still go level by level */}
  finally{setJumping(false);}
 };
 const choose=(row:Row)=>{
  const index=LEVELS.indexOf(level),next={...value,[`${level}_id`]:text(row.id),[`${level}_ar`]:text(row.name_ar),[`${level}_en`]:text(row.name_en)} as PlaceDraft;
  // A new choice clears the finer levels under it.
  for(const finer of LEVELS.slice(index+1))Object.assign(next,{[`${finer}_id`]:'',[`${finer}_ar`]:'',[`${finer}_en`]:''});
  onChange(next);setQuery('');
  if(level==='district')setOpen(false);else setLevel(LEVELS[index+1]!);
 };
 const Back=isAr?ChevronRight:ChevronLeft;
 return <div ref={containerRef} id={id} className="standard-picker standard-search-picker pm-place">
  <PickerTrigger label={t('الموقع','Location')} value={placeText(value,isAr)} placeholder={t('الدولة ← المنطقة ← المدينة ← الحي','Country → region → city → district')} open={open} disabled={disabled} icon={<ChevronDown/>}
   onClick={()=>{if(open){setOpen(false);return;}setLevel(startLevel());setQuery('');setOpen(true);}}
   onClear={placeText(value,isAr)&&!disabled?()=>onChange({...blankPlace(),latitude:value.latitude,longitude:value.longitude}):undefined} clearLabel={t('مسح الموقع','Clear the location')}/>
  <PickerPanel open={open} onClose={()=>setOpen(false)} title={t('الموقع','Location')} containerRef={containerRef} className="standard-search-picker__panel" phonePresentation="full-screen"
   primary={level!=='country'&&parentOf(level)?{label:t('تم','Done'),onClick:()=>setOpen(false)}:undefined}>
   <div className="standard-search-picker__content">
    <nav className="pm-place__steps" aria-label={t('مستويات الموقع','Location levels')}>
     {LEVELS.map((step,index)=>{const reachable=index===0||!!parentOf(step);return <button key={step} type="button" className="pm-place__step" aria-current={step===level?'step':undefined} disabled={!reachable} onClick={()=>{setLevel(step);setQuery('');}}>
      <span>{t(...LEVEL_WORDS[step])}</span><small>{pick(value,step,isAr)||'—'}</small></button>;})}
    </nav>
    <div className="standard-search-picker__search">
     <Search className="standard-search-picker__search-icon" aria-hidden="true"/>
     <input type="text" value={query} onChange={event=>setQuery(event.target.value)} onKeyDown={event=>{if(event.key==='Enter'){event.preventDefault();if(query.trim()&&shown[0])choose(shown[0]);else if(query.trim()&&elsewhere[0]&&!jumping)void jump(elsewhere[0]);}}} autoComplete="off" data-picker-initial-focus aria-label={t('ابحث في','Search')+' '+t(...LEVEL_WORDS[level])} placeholder={t('ابحث في','Search')+' '+t(...LEVEL_WORDS[level])}/>
     {query&&<IconButton label={t('مسح البحث','Clear search')} icon={<X/>} className="standard-search-picker__clear" onClick={()=>setQuery('')}/>}
    </div>
    {level!=='country'&&<Button tone="quiet" icon={<Back/>} onClick={()=>{setLevel(LEVELS[LEVELS.indexOf(level)-1]!);setQuery('');}}>{t('رجوع إلى','Back to')} {t(...LEVEL_WORDS[LEVELS[LEVELS.indexOf(level)-1]!])}</Button>}
    {read.error&&<RevealedFailureBanner placement="in-place" message={read.error} attempt={1} onRetry={read.retry}/>}
    {!(query.trim()&&!shown.length&&elsewhere.length)&&<p className="standard-search-picker__count">{read.loading&&!read.data?t('جارٍ التحميل…','Loading…'):(t('النتائج','Results')+': '+shown.length)}</p>}
    <div className="standard-search-picker__results" role="listbox" aria-label={t(...LEVEL_WORDS[level])}>
     {shown.slice(0,80).map(row=><button key={text(row.id)} type="button" role="option" aria-selected={value[`${level}_id`]===text(row.id)} className="standard-search-picker__option" onClick={()=>choose(row)}>
      <span className="standard-search-picker__option-text"><span>{isAr?text(row.name_ar)||text(row.name_en):text(row.name_en)||text(row.name_ar)}</span>{text(row.note_ar)||text(row.note_en)?<small>{isAr?text(row.note_ar):text(row.note_en)}</small>:null}</span>
     </button>)}
    </div>
    {elsewhere.length>0&&<div className="standard-search-picker__results" role="listbox" aria-label={t('في أماكن أخرى','In other places')}>
     <h3 className="pm-place__elsewhere">{t('في أماكن أخرى','In other places')}</h3>
     {elsewhere.slice(0,8).map(row=><button key={text(row.kind)+text(row.id)} type="button" role="option" aria-selected={false} disabled={jumping} className="standard-search-picker__option" onClick={()=>void jump(row)}>
      <span className="standard-search-picker__option-text"><span>{isAr?text(row.name_ar)||text(row.name_en):text(row.name_en)||text(row.name_ar)}</span><small>{isAr?text(row.note_ar):text(row.note_en)}</small></span>
     </button>)}
    </div>}
    {read.data&&!rows.length&&<p className="standard-search-picker__empty">{level==='country'?t('لا توجد بيانات جغرافية لدى الشركة بعد.','The company holds no geography yet.'):t('لا توجد بيانات تحت','Nothing is recorded under')+' '+pick(value,LEVELS[LEVELS.indexOf(level)-1]!,isAr)+'.'}</p>}
    {read.data&&rows.length>0&&!shown.length&&!elsewhere.length&&!(anywhere.loading&&wide.length>=2)&&<p className="standard-search-picker__empty">{t('لا نتائج. جرّب كلمة أخرى.','No results. Try another word.')}</p>}
   </div>
  </PickerPanel>
 </div>;
}

/**
 * The map in Wassel's colours: MapLibre GL over Esri's street basemap, repainted and stripped of text as in Wassel's CRM
 * (src/lib/map/esriBasemap.ts; owner decision 6 Dec 2026). Without VITE_ARCGIS_API_KEY it reads Esri's public World
 * Street Map (Vector), which serves local previews. MapLibre loads only when the pop-up opens.
 */
function MapCanvas({pin,aim,onPick,mapRef}:{pin:{lat:number;lng:number}|null;/** Where to look when there is no pin yet: the district or city already chosen. */aim:{lat:number;lng:number;zoom:number}|null;onPick:(at:{lat:number;lng:number})=>void;mapRef:{current:MapLibreMap|null}}){
 const {t,language,isAr}=usePmText(),box=useRef<HTMLDivElement>(null),marker=useRef<MapLibreMarker|null>(null),lib=useRef<typeof import('@/lib/map/maplibre')|null>(null);
 const [state,setState]=useState<'loading'|'ready'|'failed'>('loading'),pickRef=useRef(onPick),aimRef=useRef(aim);pickRef.current=onPick;aimRef.current=aim;
 // The chosen district or city arrived after the map was made: look there (Saad, 7 Dec 2026: Dammam opened on Riyadh).
 useEffect(()=>{const map=mapRef.current;if(!map||pin||!aim)return;map.jumpTo({center:[aim.lng,aim.lat],zoom:aim.zoom});},[aim,state]);// eslint-disable-line react-hooks/exhaustive-deps
 useEffect(()=>{
  let cancelled=false,map:MapLibreMap|null=null;
  void (async()=>{
   try{
    const [ml,esri]=await Promise.all([import('@/lib/map/maplibre'),import('@/lib/map/esriBasemap')]);
    const style=await esri.loadWasselStyle(language);
    if(cancelled||!box.current)return;
    lib.current=ml;
    const start=pin??aimRef.current??DEFAULT_MAP_CENTER;
    map=new ml.Map({container:box.current,style,center:[start.lng,start.lat],zoom:pin?15:aimRef.current?.zoom??10,attributionControl:{compact:true,customAttribution:esri.ESRI_ATTRIBUTION},dragRotate:false,pitchWithRotate:false});
    map.addControl(new ml.NavigationControl({showCompass:false}),isAr?'top-left':'top-right');
    map.on('click',event=>pickRef.current({lat:event.lngLat.lat,lng:event.lngLat.lng}));
    map.once('load',()=>{if(!cancelled)setState('ready');});
    mapRef.current=map;
   }catch{if(!cancelled)setState('failed');}
  })();
  return()=>{cancelled=true;marker.current?.remove();marker.current=null;map?.remove();mapRef.current=null;};
 },[language]);// eslint-disable-line react-hooks/exhaustive-deps
 // The pin: one draggable marker in copper, moved when the person taps, drags or picks a search result.
 useEffect(()=>{
  const map=mapRef.current,ml=lib.current;if(!map||!ml||state!=='ready')return;
  if(!pin){marker.current?.remove();marker.current=null;return;}
  if(!marker.current){const m=new ml.Marker({color:'#B8734F',draggable:true}).setLngLat([pin.lng,pin.lat]).addTo(map);m.on('dragend',()=>{const at=m.getLngLat();pickRef.current({lat:at.lat,lng:at.lng});});marker.current=m;}
  else marker.current.setLngLat([pin.lng,pin.lat]);
 },[pin,state,mapRef]);
 return <>
  <div ref={box} className="pm-map__libre" role="application" aria-label={t('خريطة: اضغط لوضع الدبوس، واسحبه لتعديله','Map: tap to drop the pin, drag it to adjust')}/>
  {state!=='ready'&&<div className="pm-map__off pm-map__off--over">{state==='failed'?<><MapPinned aria-hidden="true"/><p>{t('تعذر تحميل الخريطة. ابحث عن الحي أو المعلم أعلاه، أو أعد المحاولة لاحقاً.','The map could not load. Search the district or landmark above, or try again later.')}</p></>:<p>{t('جارٍ تحميل الخريطة…','Loading the map…')}</p>}</div>}
 </>;
}

/** The map pop-up: search the company's places, tap the map or drag the pin, then «Use this location». */
function MapPicker({value,onClose,onUse}:{value:PlaceDraft;onClose:()=>void;onUse:(place:PlaceDraft,address:string)=>void}){
 const {t,isAr}=usePmText(),api=useContext(PmApiContext);
 const [pin,setPin]=useState<{lat:number;lng:number}|null>(()=>value.latitude&&value.longitude?{lat:Number(value.latitude),lng:Number(value.longitude)}:null);
 const [found,setFound]=useState<{place:PlaceDraft;near:string}|null>(null),[looking,setLooking]=useState(false),[failure,setFailure]=useState('');
 const [query,setQuery]=useState(''),[typed,setTyped]=useState('');
 useEffect(()=>{const timer=window.setTimeout(()=>setQuery(typed.trim()),250);return()=>window.clearTimeout(timer);},[typed]);
 const search=usePmLoad(client=>query.length>=2?client.places({search:query}):Promise.resolve(null),[query]);
 const results=((search.data?.rows??[]) as Row[]);
 const mapRef=useRef<MapLibreMap|null>(null);
 // With no pin yet, open on the district (or city) already chosen in the location field, not on the default city.
 const [aim,setAim]=useState<{lat:number;lng:number;zoom:number}|null>(null);
 useEffect(()=>{
  if(pin)return;
  // The chosen level's list carries each place's centre (app_pm_places); look the chosen one up by id, not by name.
  const want=value.district_id&&value.city_id?{id:value.district_id,level:'district',parent:value.city_id,zoom:14}:value.city_id&&value.region_id?{id:value.city_id,level:'city',parent:value.region_id,zoom:11}:null;
  if(!want)return;
  let off=false;
  void api.places({level:want.level,parent:want.parent}).then(res=>{if(off)return;const row=((res?.rows??[]) as Row[]).find(r=>String(r.id)===want.id);const lat=Number(row?.lat),lng=Number(row?.lng);
   if(row&&row.lat!=null&&Number.isFinite(lat)&&Number.isFinite(lng))setAim({lat,lng,zoom:want.zoom});}).catch(()=>undefined);
  return()=>{off=true;};
 },[]);// eslint-disable-line react-hooks/exhaustive-deps
 // The place under the pin: the district outline that holds it, and the nearest named road or landmark for the address.
 const lookUp=async(at:{lat:number;lng:number})=>{
  setPin(at);setLooking(true);setFailure('');
  try{const row=await api.placeAt(Number(coord(at.lat)),Number(coord(at.lng)));setFound({place:{...value,...fromRow(row),latitude:coord(at.lat),longitude:coord(at.lng)},near:isAr?text((row.near as Row|null)?.name_ar)||text((row.near as Row|null)?.name_en):text((row.near as Row|null)?.name_en)||text((row.near as Row|null)?.name_ar)});}
  catch(reason){setFound({place:{...value,latitude:coord(at.lat),longitude:coord(at.lng)},near:''});setFailure((reason as Error)?.message||t('تعذر معرفة الحي تحت الدبوس.','The district under the pin could not be found.'));}
  finally{setLooking(false);}
 };
 const goTo=(row:Row)=>{const lat=Number(row.lat),lng=Number(row.lng);if(!Number.isFinite(lat)||!Number.isFinite(lng))return;setTyped('');setQuery('');void lookUp({lat,lng});mapRef.current?.flyTo({center:[lng,lat],zoom:row.kind==='city'?11:15});};
 const shown=found?.place??(pin?{...value,latitude:coord(pin.lat),longitude:coord(pin.lng)}:value);
 const address=found?[pick(found.place,'district',isAr),pick(found.place,'city',isAr)].filter(Boolean).join(isAr?'، ':', ')+(found.near?(isAr?' · قرب ':' · near ')+found.near:''):'';
 const kindIcon=(kind:string)=>kind==='road'?<Route aria-hidden="true"/>:kind==='landmark'?<Landmark aria-hidden="true"/>:<MapPin aria-hidden="true"/>;
 return <Overlay open size="wide" phonePresentation="full-screen" title={t('اختيار الموقع على الخريطة','Pick the location on the map')} onClose={onClose}
  primary={{label:t('استخدام هذا الموقع','Use this location'),busy:looking,disabledReason:pin?undefined:t('ضع الدبوس على الخريطة أو اختر مكاناً من البحث.','Drop the pin on the map or pick a place from the search.'),onClick:()=>{if(pin)onUse(shown,address);}}}>
  <div className="pm-map">
   <div className="pm-map__search">
    <TextField label={t('ابحث عن حي أو شارع أو معلم','Search a district, road or landmark')} value={typed} onChange={setTyped} autoComplete="off"/>
    {query.length>=2&&<div className="pm-map__results" role="listbox" aria-label={t('نتائج البحث','Search results')}>
     {search.loading&&!search.data&&<p className="pm-map__note">{t('جارٍ البحث…','Searching…')}</p>}
     {search.error&&<RevealedFailureBanner placement="in-place" message={search.error} attempt={1} onRetry={search.retry}/>}
     {results.slice(0,15).map(row=><button key={text(row.kind)+text(row.id)} type="button" role="option" aria-selected={false} className="pm-map__result" onClick={()=>goTo(row)}>
      {kindIcon(text(row.kind))}<span><strong>{isAr?text(row.name_ar)||text(row.name_en):text(row.name_en)||text(row.name_ar)}</strong><small>{isAr?text(row.note_ar):text(row.note_en)}</small></span></button>)}
     {search.data&&!results.length&&<p className="pm-map__note">{t('لا نتائج. جرّب اسماً آخر أو ضع الدبوس على الخريطة.','No results. Try another name or drop the pin on the map.')}</p>}
    </div>}
   </div>
   <div className="pm-map__canvas">
    <MapCanvas pin={pin} aim={aim} onPick={at=>{void lookUp(at);}} mapRef={mapRef}/>
   </div>
   <div className="pm-map__chosen" aria-live="polite">
    <MapPin aria-hidden="true"/>
    {pin?<div><strong>{placeText(shown,isAr)||t('خارج المناطق المسجلة','Outside the recorded areas')}</strong><small><bdi>{coord(pin.lat)}, {coord(pin.lng)}</bdi>{address?' · '+address:''}</small></div>
     :<div><strong>{t('لم يوضع دبوس بعد','No pin yet')}</strong><small>{t('اضغط على الخريطة حيث المبنى، أو اختر من البحث.','Tap the map where the building is, or pick from the search.')}</small></div>}
   </div>
   {failure&&<RevealedFailureBanner placement="in-place" message={failure+' '+t('حُفظ موضع الدبوس؛ اختر الحي من حقل الموقع.','The pin is kept; choose the district in the location box.')} attempt={1}/>}
  </div>
 </Overlay>;
}

/** The place cells of a new building in the form's grid: location (one box), «Pick on map», and the address. */
export function PmPlaceField({idPrefix,value,address,onChange,onAddress,disabled}:{idPrefix:string;value:PlaceDraft;address:string;onChange:(place:PlaceDraft,address?:string)=>void;onAddress:(address:string)=>void;disabled?:boolean}){
 const {t}=usePmText(),[mapOpen,setMapOpen]=useState(false),pinned=!!(value.latitude&&value.longitude);
 return <>
  <div className="cr-cell" data-span="6" data-field-holder><PlaceCascade id={idPrefix+'-place'} value={value} onChange={place=>onChange(place)} disabled={disabled}/></div>
  <div className="cr-cell" data-span="2" data-field-holder><Button tone="secondary" fullWidth className="pm-place__map-button" icon={pinned?<MapPinned/>:<MapPin/>} disabled={disabled} onClick={()=>setMapOpen(true)}>{pinned?t('تغيير الدبوس','Move the pin'):t('اختيار على الخريطة','Pick on map')}</Button>
   {pinned&&<p className="pm-place__pinned"><bdi>{Number(value.latitude).toFixed(5)}, {Number(value.longitude).toFixed(5)}</bdi></p>}</div>
  <div className="cr-cell" data-span="4" data-field-holder><TextField id={idPrefix+'-address'} label={t('العنوان','Address')} value={address} onChange={onAddress} maxLength={300}/></div>
  {mapOpen&&<MapPicker value={value} onClose={()=>setMapOpen(false)} onUse={(place,filled)=>{setMapOpen(false);onChange(place,!address.trim()&&filled?filled:undefined);}}/>}
 </>;
}
