/** Inspection UI boundaries: preserve every untouched member of an original result object. */
import type {Row} from '@/lib/propertyManagement/api';
export interface InspectionItem {key:string;label_ar:string;label_en:string;photo_required:boolean;reading:boolean}
export type InspectionResult={condition?:string;note?:string;reading?:string};
export type InspectionResults=Record<string,InspectionResult>;
export function inspectionPayload(saved:InspectionResults,edits:InspectionResults):InspectionResults{
 return Object.fromEntries(Object.entries(edits).map(([key,patch])=>[key,{...saved[key],...patch}]));
}
export function inspectionSource(row:Row){return JSON.stringify([row.id,row.version,row.status,row.template_version,row.items,row.results,row.photos,row.missing,row.can_edit]);}
/** A read can confirm present values, not attribute an unacknowledged save to this actor. */
export function inspectionEntriesPresent(row:Row,baselineVersion:number,payload:InspectionResults){
 const results=(row.results??{}) as InspectionResults;
 return Number(row.version)>baselineVersion&&Object.entries(payload).every(([key,expected])=>Object.entries(expected).every(([field,value])=>results[key]?.[field as keyof InspectionResult]===value));
}
