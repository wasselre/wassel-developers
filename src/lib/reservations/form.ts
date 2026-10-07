import type { AppRecord } from '@/types';
import { linkedId } from '@/lib/inventory/commercial';

export function riyadhToday(): string {
  return new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Riyadh',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
}
export function reservationExpiry(date: string, days: number): string {
  const start = new Date(`${date}T00:00:00+03:00`).getTime();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(start) || new Date(start+3*3600000).toISOString().slice(0,10)!==date || !Number.isInteger(days) || days < 1 || days > 90) throw Error('Choose a valid date and a reservation duration of 1–90 days.');
  return new Date(start+days*86400000).toISOString();
}
export function clientDocumentFields(client?: AppRecord): {client_name:string;client_phone:string;client_email:string;client_id_number:string} {
  const d = client?.data ?? {};
  const first = (...keys: string[]) => String(keys.map(k=>d[k]).find(v=>v != null && v !== '') ?? '');
  return {client_name:first('client_name','name','name_ar','name_en'),client_phone:first('client_phone','phone_number','phone','mobile'),client_email:first('client_email','email'),client_id_number:first('client_id_number','national_id','id_number','identity_number')};
}
/** Search all scoped clients, then cap results. Blank searches never list clients. */
export function searchReservationClients(clients: AppRecord[], query: string): {items: AppRecord[]; total: number} {
  const normalize = (value: string) => value.normalize('NFKC').replace(/[٠-٩۰-۹]/g,c=>String(c.charCodeAt(0)-(c <= '٩' ? 1632 : 1776))).toLocaleLowerCase().trim();
  const term=normalize(query), digits=term.replace(/[^0-9]/g,'');
  if(!term)return {items:[],total:0};
  const matches=clients.filter(c=>{
    const fields=clientDocumentFields(c);
    return normalize(fields.client_name).includes(term) || (!!digits && /^[+\d\s().-]+$/.test(term) && normalize(fields.client_phone).replace(/[^0-9]/g,'').includes(digits));
  });
  return {items:matches.slice(0,50),total:matches.length};
}
/** Resolve a legally linked parcel; never guess between multiple unlinked parcels. */
export function unitDocumentFields(unit?: AppRecord, project?: AppRecord): {unit_model:string;unit_number:string;unit_area:string;plan_number:string;parcel_number:string;project_name:string} {
  const d = unit?.data ?? {}, pd = project?.data ?? {};
  const parcels = Array.isArray(pd.project_parcels) ? pd.project_parcels as Record<string,unknown>[] : [];
  const match = (d.parcel_reference ? parcels.find(p=>p.parcel_reference === d.parcel_reference) : undefined) ?? (parcels.length===1 ? parcels[0] : undefined);
  return {unit_model:String(d.unit_model ?? ''),unit_number:String(d.unit_number ?? ''),unit_area:String(d.unit_area ?? ''),plan_number:String(d.plan_number ?? match?.plan_number ?? ''),parcel_number:String(d.parcel_number ?? match?.parcel_number ?? ''),project_name:String(pd.project_name ?? '')};
}
export function projectForUnit(unit: AppRecord | undefined, projects: AppRecord[]): AppRecord | undefined {
  return projects.find(p=>p.id===linkedId(unit?.data.project_id));
}
