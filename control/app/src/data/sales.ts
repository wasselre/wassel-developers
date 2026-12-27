// HQ sales (docs/hq/sales.md): the companies Wassel sells to, their people, every contact with them, their stage, and
// the brokers who referred them with each broker's commission. Every call is a public.hq_sales_* function of the
// control database, which checks the operator's key; the app only hides what the database would refuse.
import { call, HqRefusal, type HqSource } from './hq';

export const SALES_VIEW = 'hq.sales.view';
export const SALES_MANAGE = 'hq.sales.manage';
export const BROKERS_VIEW = 'hq.sales.brokers.view';
export const BROKERS_MANAGE = 'hq.sales.brokers.manage';
/** Plan and record your own visits («زيارات اليوم»). */
export const VISITS = 'hq.sales.visits';
/** See everyone's visit plans, to read. */
export const VISITS_ALL = 'hq.sales.visits.all';
/** Change other people's plans. */
export const VISITS_PLAN_ALL = 'hq.sales.visits.plan_all';
export const FOLLOWUPS = 'hq.sales.followups';

export type SalesStage = 'lead' | 'contacted' | 'meeting' | 'demo' | 'trial' | 'won' | 'lost';
/** The pipeline in order; won and lost close it. */
export const STAGES: SalesStage[] = ['lead', 'contacted', 'meeting', 'demo', 'trial', 'won', 'lost'];
export const OPEN_STAGES: SalesStage[] = ['lead', 'contacted', 'meeting', 'demo', 'trial'];
export type Checked = 'confirmed' | 'confirmed_web' | 'wafi' | 'maybe_not_residential' | 'unverified';
export const CHECKED: Checked[] = ['confirmed', 'confirmed_web', 'wafi', 'maybe_not_residential', 'unverified'];
export type LeadSource = 'referral' | 'personal' | 'event' | 'linkedin' | 'cold_call' | 'whatsapp' | 'website' | 'other';
export const LEAD_SOURCES: LeadSource[] = ['referral', 'personal', 'event', 'linkedin', 'cold_call', 'whatsapp', 'website', 'other'];
export type LostReason = 'price' | 'other_system' | 'timing' | 'no_need' | 'no_reply' | 'not_developer' | 'other';
export const LOST_REASONS: LostReason[] = ['price', 'other_system', 'timing', 'no_need', 'no_reply', 'not_developer', 'other'];
export type ActivityKind = 'call' | 'whatsapp' | 'email' | 'meeting' | 'demo' | 'visit' | 'other';
export const ACTIVITY_KINDS: ActivityKind[] = ['call', 'whatsapp', 'email', 'meeting', 'demo', 'visit', 'other'];
/** How a visit went; the database moves the stage by it (interested → «تواصل أولي», not interested or not a fit → «لم تتم»). */
export type VisitResult = 'interested' | 'revisit' | 'not_interested' | 'not_fit';
export const VISIT_RESULTS: VisitResult[] = ['interested', 'revisit', 'not_interested', 'not_fit'];
/**
 * Where a visit's result takes a company in a given stage, or null when it stays: the same rule as
 * hq_sales_activity_add (migration 20261217100000), so the window can say it before saving. Interest brings a lead or
 * a lost company to «تواصل أولي» and never moves a later stage back; not interested / not a fit end an open company;
 * a signed company never moves.
 */
export function visitStageMove(stage: SalesStage, result: VisitResult): SalesStage | null {
  if (result === 'interested') return stage === 'lead' || stage === 'lost' ? 'contacted' : null;
  if (result === 'revisit') return stage === 'lost' ? 'contacted' : null;
  if (result === 'not_interested' || result === 'not_fit') return stage === 'won' || stage === 'lost' ? null : 'lost';
  return null;
}
/** A visit step's words as the database keeps them; the screens say it in the person's language. */
export const VISIT_STEP = 'زُرها مرة أخرى';
/** A company's size, largest first; null is «لم يُقدَّر». */
export type CompanySize = 'very_large' | 'large' | 'medium' | 'small' | 'very_small';
export const SIZES: CompanySize[] = ['very_large', 'large', 'medium', 'small', 'very_small'];
/** Where a size comes from: the research file, the estimate from the number of projects, or a person. */
export type SizeFrom = 'file' | 'estimate' | 'person';
export type CommissionKind = 'percent' | 'fixed';
export type CommissionStatus = 'pending' | 'due' | 'paid' | 'cancelled';
export const COMMISSION_STATUSES: CommissionStatus[] = ['pending', 'due', 'paid', 'cancelled'];

export type SalesOwner = { id: string; name: string | null; email: string | null };

export type SalesRow = {
  id: string; number: number; name: string; city: string | null; checked: Checked; stage: SalesStage;
  ownerId: string | null; source: LeadSource | null; nextStep: string | null; nextStepOn: string | null;
  lastContactAt: string | null; contacts: number; units: string | null; projects: number | null;
  stageChangedAt: string; updatedAt: string;
  /** Names of the brokers who referred it; null without hq.sales.brokers.view. */
  brokers: string[] | null;
  regionId: string | null; regionAr: string | null; regionEn: string | null;
  cityId: string | null; cityAr: string | null; cityEn: string | null;
  districtId: string | null; districtAr: string | null; districtEn: string | null;
  officeLat: number | null; officeLng: number | null;
  /** Where the map may put a company without office coordinates: its district's or city's centre. */
  approxLat: number | null; approxLng: number | null; approxOf: 'district' | 'city' | null;
  /** For a city-level position: the city it stands for, so the map gathers those companies into one marker. */
  approxCityId?: string | null; approxCityAr?: string | null; approxCityEn?: string | null;
  projectsValueSar: number | null; dealValueSar: number | null;
  size?: CompanySize | null; sizeFrom?: SizeFrom | null;
  /** The last visit (anyone's), what came of it, and how many visits in all. */
  lastVisitAt?: string | null; lastVisitResult?: VisitResult | null; visits?: number;
};

/** One company in the caller's plan for today or tomorrow, as the list and the map mark it. */
export type MyVisit = { id: string; prospectId: string; day: string; status: VisitStatus };

export type SalesList = {
  today: string; brokersVisible: boolean; owners: SalesOwner[]; items: SalesRow[]; meetingsThisWeek: number;
  myVisits?: MyVisit[];
};

export type SalesProspect = {
  id: string; number: number; ref: string | null; name: string; city: string | null; cities: string | null;
  checked: Checked; dataSource: string | null; wafiLicences: string | null; crNumber: string | null;
  projects: number | null; units: string | null; projectTypes: string | null; sizeClass: string | null;
  website: string | null; phone: string | null; email: string | null; social: string | null; about: string | null;
  ownerId: string | null; stage: SalesStage; source: LeadSource | null; nextStep: string | null; nextStepOn: string | null;
  /** What the next step is, and who does it. */
  nextStepKind?: 'follow' | 'visit' | 'none' | null; nextStepBy?: string | null;
  lostReason: LostReason | null; notes: string | null; clientSlug: string | null; websiteRequestId: string | null;
  stageChangedAt: string; createdAt: string; updatedAt: string;
  officeLat: number | null; officeLng: number | null; officeMapsUrl: string | null;
  projectsValueSar: number | null; dealValueSar: number | null;
  size?: CompanySize | null; sizeFrom?: SizeFrom | null;
};

export type SalesLocation = {
  countryId: string | null; countryAr: string | null; countryEn: string | null;
  regionId: string | null; regionAr: string | null; regionEn: string | null;
  cityId: string | null; cityAr: string | null; cityEn: string | null;
  districtId: string | null; districtAr: string | null; districtEn: string | null;
  /** With no location yet: the place the research city text reads as, for the editor to start from. */
  suggested?: { countryId: string | null; regionId: string | null; cityId: string | null; uncertain?: boolean } | null;
};

export type TranscriptStatus = 'none' | 'pending' | 'done' | 'failed';
export type SalesFile = {
  id: string; prospectId: string; activityId: number | null; kind: 'file' | 'voice'; name: string; mime: string; size: number;
  durationS: number | null; transcript: string | null; transcriptStatus: TranscriptStatus; transcriptLang: string | null;
  transcriptAt: string | null; createdAt: string; byName: string | null;
};

export type GeoLevel = 'countries' | 'regions' | 'cities' | 'districts';
export type GeoPlace = {
  id: string; ar: string; en: string | null; parentId: string | null;
  /** Cities picked on their own carry their region. */
  regionAr?: string; regionEn?: string | null; countryId?: string;
  /** Districts carry their centre. */
  lat?: number | null; lng?: number | null;
};

export type SalesContact = { id: string; name: string; role: string | null; phone: string | null; email: string | null; main: boolean };
export type SalesActivity = {
  id: number; at: string; kind: ActivityKind; withWhom: string | null;
  /** Empty when the contact was logged with only a voice note. */
  outcome: string | null; byName: string | null; voice: SalesFile | null;
  /** A visit's result. */
  visitResult?: VisitResult | null;
  /** Its voice note was deleted: the contact says so. */
  voiceRemoved?: boolean;
};
export type SalesStageMove = { from: SalesStage | null; to: SalesStage; at: string; byName: string | null };

export type SalesReferral = {
  id: string; prospectId: string; brokerId: string; brokerName: string; referredOn: string;
  commissionKind: CommissionKind; commissionPercent: number | null; commissionSar: number | null;
  status: CommissionStatus; paidOn: string | null; paidSar: number | null; note: string | null;
  /** Present in a broker's list. */
  prospectName?: string; prospectStage?: SalesStage;
};

export type SalesDetail = {
  prospect: SalesProspect; location: SalesLocation; files: SalesFile[]; contacts: SalesContact[]; activities: SalesActivity[]; history: SalesStageMove[];
  brokersVisible: boolean; referrals: SalesReferral[] | null;
  /** Who may be given what comes next, the caller first. */
  team?: SalesTeammate[];
};

export type SalesTeammate = SalesOwner & { follows: boolean; visits: boolean };

/** What comes next for a company: another visit (into that person's plan), a follow-up, or nothing. */
export type NextInput = { kind: 'visit'; on: string; by?: string | null } | { kind: 'follow'; step: string; on: string; by?: string | null } | { kind: 'none' };

export type SalesBroker = {
  id: string; number: number; name: string; kind: 'person' | 'company'; phone: string | null; email: string | null;
  commissionKind: CommissionKind; commissionPercent: number | null; commissionSar: number | null;
  note: string | null; active: boolean; referred: number; won: number; due: number; paid: number;
  /** Fixed amounts due; a due percentage is only counted, as its amount waits for the subscription. */
  dueFixedSar: number; duePercent: number; paidSar: number;
  referrals: SalesReferral[];
};

export type ProspectFields = Partial<{
  name: string; city: string | null; checked: Checked; website: string | null; phone: string | null; email: string | null;
  social: string | null; about: string | null; crNumber: string | null; projects: number | null; units: string | null;
  projectTypes: string | null; ownerId: string | null; stage: SalesStage; source: LeadSource | null;
  nextStep: string | null; nextStepOn: string | null; lostReason: LostReason | null; notes: string | null;
  websiteRequestId: string | null;
  countryId: string | null; regionId: string | null; cityId: string | null; districtId: string | null;
  officeLat: number | null; officeLng: number | null; officeMapsUrl: string | null;
  projectsValueSar: number | null; dealValueSar: number | null;
  size: CompanySize | null;
}>;

/** A stored voice note, sent with the contact it belongs to. */
export type VoiceInput = { path: string; name: string; mime: string; size: number; durationS: number | null };
export type ActivityInput = {
  kind: ActivityKind; outcome?: string | null; at?: string | null; withWhom?: string | null; voice?: VoiceInput | null;
  /** Present to change the company's next step in the same save. */
  nextStep?: string | null; nextStepOn?: string | null;
  /** The caller's own planned visit this contact records: saved as a visit, and the plan marks it done. */
  visitId?: string | null;
  /** A visit's result, which moves the stage. */
  visitResult?: VisitResult | null;
  /** Why a visit that ends the company ended it; the database picks a default without it. */
  lostReason?: LostReason | null;
  /** What comes next, saved with the contact. */
  next?: NextInput | null;
};
export type ContactInput = { name: string; role?: string | null; phone?: string | null; email?: string | null; main?: boolean };
export type BrokerInput = {
  name: string; kind: 'person' | 'company'; phone?: string | null; email?: string | null;
  commissionKind: CommissionKind; commissionPercent?: number | null; commissionSar?: number | null;
  note?: string | null; active?: boolean;
};
/** Status: left out keeps a cancelled referral cancelled and otherwise follows the stage; 'active' reopens a cancelled
 * one; 'paid' needs its day and amount. Pending and due are the stage's, never chosen; a paid referral is final. */
export type ReferralStatusInput = 'active' | 'cancelled' | 'paid';
export type ReferralInput = Partial<{
  referredOn: string; commissionKind: CommissionKind; commissionPercent: number | null; commissionSar: number | null;
  status: ReferralStatusInput | null; paidOn: string | null; paidSar: number | null; note: string | null;
}>;

type Saved = { ok: true; id: string; number?: number; stage?: SalesStage; status?: CommissionStatus };

export const loadSales = (source: HqSource) => call<SalesList>(source, 'hq_sales_list');
export const loadProspect = (source: HqSource, id: string) => call<SalesDetail>(source, 'hq_sales_prospect', { p_id: id });
export const saveProspect = (source: HqSource, id: string | null, fields: ProspectFields) =>
  call<Saved>(source, 'hq_sales_prospect_save', { p_id: id, p_fields: fields });
export const addActivity = (source: HqSource, prospectId: string, activity: ActivityInput) =>
  call<Saved>(source, 'hq_sales_activity_add', { p_prospect: prospectId, p_activity: activity });
export const saveContact = (source: HqSource, prospectId: string, id: string | null, contact: ContactInput) =>
  call<Saved>(source, 'hq_sales_contact_save', { p_prospect: prospectId, p_id: id, p_contact: contact });
export const deleteContact = (source: HqSource, id: string) => call<Saved>(source, 'hq_sales_contact_delete', { p_id: id });
export const loadBrokers = (source: HqSource) => call<{ items: SalesBroker[] }>(source, 'hq_sales_brokers');
export const saveBroker = (source: HqSource, id: string | null, broker: BrokerInput) =>
  call<Saved>(source, 'hq_sales_broker_save', { p_id: id, p_broker: broker });
export const saveReferral = (source: HqSource, prospectId: string, brokerId: string, referral: ReferralInput) =>
  call<Saved>(source, 'hq_sales_referral_save', { p_prospect: prospectId, p_broker: brokerId, p_referral: referral });
export const deleteReferral = (source: HqSource, id: string) => call<Saved>(source, 'hq_sales_referral_delete', { p_id: id });
/** Takes a payment back: right after recording it ('undo') or because it was recorded by mistake. */
export const unpayReferral = (source: HqSource, id: string, reason: 'undo' | 'mistake') =>
  call<Saved>(source, 'hq_sales_referral_unpay', { p_id: id, p_reason: reason });

// ---------------------------------------------------------------------------------------------------------------
// Location, files and voice notes (control migration 20261215100000; the hq-sales function).

export const SALES_BUCKET = 'hq-sales';
export const MAX_SALES_FILE_BYTES = 50 * 1024 * 1024;

const geoCache = new WeakMap<HqSource, Map<string, Promise<GeoPlace[]>>>();
/** One level of the geography under its parent (cities: null for every city); kept for the page's life. */
export function loadGeo(source: HqSource, level: GeoLevel, parent: string | null = null): Promise<GeoPlace[]> {
  const cache = geoCache.get(source) ?? new Map<string, Promise<GeoPlace[]>>();
  geoCache.set(source, cache);
  const key = `${level}:${parent ?? ''}`;
  let found = cache.get(key);
  if (!found) {
    found = call<GeoPlace[]>(source, 'hq_sales_geo', { p_level: level, p_parent: parent });
    found.catch(() => cache.delete(key));
    cache.set(key, found);
  }
  return found;
}

type Bucket = {
  upload: (path: string, file: Blob, options?: { contentType?: string; upsert?: boolean }) => PromiseLike<{ data: unknown; error: unknown }>;
  remove: (paths: string[]) => PromiseLike<{ data: unknown; error: unknown }>;
};
function bucket(source: HqSource): Bucket {
  const storage = source.storage?.from(SALES_BUCKET) as unknown as Bucket | undefined;
  if (!storage || typeof storage.upload !== 'function') throw new HqRefusal('failed');
  return storage;
}

const TYPES: Record<string, string> = {
  pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', heic: 'image/heic',
  txt: 'text/plain', csv: 'text/csv', doc: 'application/msword', xls: 'application/vnd.ms-excel', ppt: 'application/vnd.ms-powerpoint',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac', wav: 'audio/wav', ogg: 'audio/ogg', webm: 'audio/webm',
};
/** The type a file is stored as: the browser's when it names one, else by its extension. */
export function salesFileMime(file: File): string {
  const given = (file.type || '').split(';')[0]!.trim().toLowerCase();
  if (given) return given === 'video/webm' ? 'audio/webm' : given;
  return TYPES[file.name.split('.').pop()?.toLowerCase() ?? ''] ?? 'application/octet-stream';
}

/** Reserves a place for one company's upload and stores the file there; the caller registers it. */
async function store(source: HqSource, prospectId: string, file: File): Promise<{ path: string; name: string; mime: string; size: number }> {
  if (file.size <= 0 || file.size > MAX_SALES_FILE_BYTES) throw new HqRefusal('file_too_large');
  const mime = salesFileMime(file);
  const { path } = await call<{ path: string }>(source, 'hq_sales_file_reserve', { p_prospect: prospectId, p_name: file.name.slice(0, 200) });
  const stored = await bucket(source).upload(path, file, { contentType: mime, upsert: false });
  if (stored.error) {
    const text = String((stored.error as { message?: string })?.message ?? '');
    throw new HqRefusal(/mime|type/i.test(text) ? 'file_type_not_allowed' : /size|large/i.test(text) ? 'file_too_large' : 'upload_failed');
  }
  return { path, name: file.name.slice(0, 200), mime, size: file.size };
}

/** Keeps a file on a company. A refused record discards the stored copy. */
export async function uploadSalesFile(source: HqSource, prospectId: string, file: File): Promise<SalesFile> {
  const stored = await store(source, prospectId, file);
  try {
    return await call<SalesFile>(source, 'hq_sales_file_register', { p_prospect: prospectId, p_file: { ...stored, kind: 'file' } });
  } catch (error) {
    await bucket(source).remove([stored.path]);
    throw error;
  }
}

/**
 * Logs a contact, with its voice note when there is one: the recording is stored first, then the contact and the note
 * are saved together (a refused save discards the recording). Transcription is asked for separately.
 */
export async function addActivityWithVoice(source: HqSource, prospectId: string, activity: ActivityInput, voice: { file: File; durationS: number | null } | null) {
  if (!voice) return addActivity(source, prospectId, activity);
  const stored = await store(source, prospectId, voice.file);
  try {
    return await call<Saved & { voiceId: string | null }>(source, 'hq_sales_activity_add', {
      p_prospect: prospectId, p_activity: { ...activity, voice: { ...stored, durationS: voice.durationS } } });
  } catch (error) {
    await bucket(source).remove([stored.path]);
    throw error;
  }
}

export const setActivityOutcome = (source: HqSource, activityId: number, outcome: string) =>
  call<Saved>(source, 'hq_sales_activity_outcome', { p_id: activityId, p_outcome: outcome });

async function salesFunction<T>(source: HqSource, path: string, body: Record<string, unknown>): Promise<T> {
  if (!source.functions) throw new HqRefusal(path === 'transcribe' ? 'transcription_not_set_up' : 'failed');
  const { data, error } = await source.functions.invoke(`hq-sales/${path}`, { body });
  if (error) {
    const answer = (await (error as { context?: { json?: () => Promise<unknown> } }).context?.json?.().catch(() => null)) as { error?: unknown } | null;
    throw new HqRefusal(typeof answer?.error === 'string' && /^[a-z_]+$/.test(answer.error) ? answer.error : 'failed');
  }
  return (data as { result: T })?.result;
}

/** A ten-minute link to open or play one company file. */
export const salesFileUrl = (source: HqSource, id: string) =>
  salesFunction<{ url: string; name: string; mime: string; size: number }>(source, 'file-url', { id });
/** Lets a file go; the function removes its stored copy. */
export const deleteSalesFile = (source: HqSource, id: string) => salesFunction<{ deleted: string | null }>(source, 'file-delete', { id });
/** A Google Maps short link's full address (followed by the function; only Google's own short links). */
export const expandMapsLink = (source: HqSource, url: string) => salesFunction<{ url: string }>(source, 'expand-link', { url });
/** Starts turning a voice note into text, or (check) collects a finished transcript. */
export const transcribeVoice = (source: HqSource, fileId: string, check = false) =>
  salesFunction<{ status: TranscriptStatus }>(source, 'transcribe', check ? { fileId, check: true } : { fileId });

/** Whole days from today to a YYYY-MM-DD date (negative when the date has passed). */
export function daysFrom(today: string, day: string): number {
  return Math.round((Date.parse(`${day}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
}

/** A next step is late when its date has passed and the company is still in the pipeline. */
export function isLate(row: Pick<SalesRow, 'stage' | 'nextStepOn'>, today: string): boolean {
  return Boolean(row.nextStepOn) && OPEN_STAGES.includes(row.stage) && daysFrom(today, row.nextStepOn!) < 0;
}

/** In the middle of the pipeline and no contact for more than 14 days (or never). */
export function isQuiet(row: Pick<SalesRow, 'stage' | 'lastContactAt'>, today: string): boolean {
  if (!['contacted', 'meeting', 'demo', 'trial'].includes(row.stage)) return false;
  if (!row.lastContactAt) return true;
  return daysFrom(row.lastContactAt.slice(0, 10), today) > 14;
}

// ---------------------------------------------------------------------------------------------------------------
// «زيارات اليوم»: a person's plan of visits (control migration 20261216100000).

export type VisitStatus = 'planned' | 'visited' | 'dropped';
export type SalesVisit = {
  id: string; prospectId: string; day: string; position: number; status: VisitStatus;
  activityId: number | null; outcome: string | null; visitedAt: string | null; result?: VisitResult | null;
  name: string; stage: SalesStage; nextStep: string | null; nextStepOn: string | null; phone: string | null;
  officeLat: number | null; officeLng: number | null; mapsUrl: string | null;
  /** With no office point: the district's or city's centre, drawn as approximate. */
  approxLat: number | null; approxLng: number | null; approxOf: 'district' | 'city' | null;
  districtAr: string | null; districtEn: string | null; cityAr: string | null; cityEn: string | null; city: string | null;
  /** Who the company is, for the card; missing from an older database. */
  size?: CompanySize | null; sizeFrom?: SizeFrom | null; projectsValueSar?: number | null; website?: string | null;
  companyPhone?: string | null; contacts?: SalesContact[];
  lastAt?: string | null; lastKind?: ActivityKind | null; lastResult?: VisitResult | null;
};
export type SalesVisitPlan = {
  today: string; day: string; userId: string; own: boolean; canPlan: boolean;
  items: SalesVisit[];
  /** For today: what was planned in the last seven days and not reached. */
  leftover: SalesVisit[];
  /** With hq.sales.visits.all: the people with plans around these days (the caller first). */
  people: SalesOwner[] | null;
  /** The week the day falls in, Sunday first. */
  week?: { day: string; planned: number; visited: number }[];
};

/** A company's website as a link: typed with or without its https. */
export const websiteUrl = (website: string) => (/^https?:\/\//i.test(website.trim()) ? website.trim() : `https://${website.trim()}`);

export const loadVisits = (source: HqSource, day: string, user: string | null = null) =>
  call<SalesVisitPlan>(source, 'hq_sales_visits', { p_day: day, p_user: user });
export const addVisits = (source: HqSource, day: string, prospects: string[], user: string | null = null) =>
  call<{ ok: true; added: number; ids: string[] }>(source, 'hq_sales_visit_add', { p_day: day, p_prospects: prospects, ...(user ? { p_user: user } : {}) });
export const removeVisit = (source: HqSource, id: string) => call<Saved>(source, 'hq_sales_visit_remove', { p_id: id });
/** Keeps the row's id; `merged` when that day already had the company, whose row (`id`) stays. */
export const moveVisit = (source: HqSource, id: string, day: string) =>
  call<Saved & { merged?: boolean }>(source, 'hq_sales_visit_move', { p_id: id, p_day: day });
/** Lets a company not reached leave «لم تتم زيارتها»; undo brings it back. */
export const dropVisit = (source: HqSource, id: string, undo = false) => call<Saved>(source, 'hq_sales_visit_drop', { p_id: id, p_undo: undo });

export type SalesFollowup = {
  prospectId: string; name: string; stage: SalesStage; nextStep: string | null; nextStepOn: string | null;
  kind: 'follow' | 'visit' | null; byId: string | null;
  lastAt: string | null; lastKind: ActivityKind | null; lastResult: VisitResult | null; lastWith: string | null; lastText: string | null;
  districtAr: string | null; districtEn: string | null; cityAr: string | null; cityEn: string | null; city: string | null;
};
export type SalesFollowups = { today: string; userId: string; people: SalesOwner[]; items: SalesFollowup[] };

export const loadFollowups = (source: HqSource) => call<SalesFollowups>(source, 'hq_sales_followups');
export const saveNext = (source: HqSource, prospectId: string, next: NextInput) =>
  call<Saved>(source, 'hq_sales_next_save', { p_prospect: prospectId, p_next: next });

/** How far ahead a visit can be planned, as the database allows. */
export const PLAN_DAYS = 30;

export function addDays(day: string, days: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}
/** The day after a YYYY-MM-DD day. */
export const nextDay = (day: string): string => addDays(day, 1);
/** The Sunday the day's week starts on. */
export const weekStart = (day: string): string => addDays(day, -new Date(`${day}T00:00:00Z`).getUTCDay());

/** Today in Riyadh, as the database counts days. */
export function riyadhToday(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

/** Where a visit is: the office's point, else its district's or city's centre (approximate), else nowhere. */
export function visitPoint(visit: Pick<SalesVisit, 'officeLat' | 'officeLng' | 'approxLat' | 'approxLng'>): { lat: number; lng: number; approx: boolean } | null {
  if (visit.officeLat !== null && visit.officeLng !== null) return { lat: Number(visit.officeLat), lng: Number(visit.officeLng), approx: false };
  if (visit.approxLat !== null && visit.approxLng !== null) return { lat: Number(visit.approxLat), lng: Number(visit.approxLng), approx: true };
  return null;
}

/** Kilometres between two points on the earth. */
export function kmBetween(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLng = (b.lng - a.lng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.min(1, Math.sqrt(h)));
}

type Placed = Pick<SalesVisit, 'officeLat' | 'officeLng' | 'approxLat' | 'approxLng'> & { approxOf?: SalesVisit['approxOf'] };

/** Where a visit stands in a route: its office or its district's centre; a city's centre is too far off to drive to. */
export function routePoint(visit: Placed): { lat: number; lng: number } | null {
  const point = visitPoint(visit);
  return point && !(point.approx && visit.approxOf === 'city') ? point : null;
}

/**
 * The visits in driving order from a starting point: each next stop the nearest to the last (those with no place, or
 * only their city's, keep their plan order at the end).
 */
export function nearestFirst<T extends Placed>(visits: T[], from: { lat: number; lng: number }): T[] {
  const placed = visits.map((visit) => ({ visit, point: routePoint(visit) }));
  const left = placed.filter((entry) => entry.point);
  const order: T[] = [];
  let at = from;
  while (left.length > 0) {
    let best = 0;
    for (let i = 1; i < left.length; i += 1) if (kmBetween(at, left[i]!.point!) < kmBetween(at, left[best]!.point!)) best = i;
    const [next] = left.splice(best, 1);
    order.push(next!.visit);
    at = next!.point!;
  }
  return [...order, ...placed.filter((entry) => !entry.point).map((entry) => entry.visit)];
}

/** Google Maps directions to one place: its point, else its Maps link. */
export function directionsUrl(visit: Pick<SalesVisit, 'officeLat' | 'officeLng' | 'approxLat' | 'approxLng' | 'mapsUrl'>): string | null {
  if (visit.officeLat === null && visit.mapsUrl) return visit.mapsUrl;
  const point = visitPoint(visit);
  return point ? `https://www.google.com/maps/dir/?api=1&destination=${point.lat},${point.lng}&travelmode=driving` : visit.mapsUrl;
}

/** Google allows nine stops between the start and the destination of one link. */
export const ROUTE_STOPS = 10;

/** Google Maps directions through stops in order, from where the person is: one link per ten stops. */
export function routeUrls(points: { lat: number; lng: number }[]): string[] {
  const urls: string[] = [];
  for (let start = 0; start < points.length; start += ROUTE_STOPS) {
    const part = points.slice(start, start + ROUTE_STOPS);
    const destination = part[part.length - 1]!;
    const waypoints = part.slice(0, -1).map((point) => `${point.lat},${point.lng}`).join('|');
    // The first part starts where the person is; the next ones from the last stop before them.
    const origin = start > 0 ? `&origin=${points[start - 1]!.lat},${points[start - 1]!.lng}` : '';
    urls.push(`https://www.google.com/maps/dir/?api=1${origin}&destination=${destination.lat},${destination.lng}${
      waypoints ? `&waypoints=${encodeURIComponent(waypoints)}` : ''}&travelmode=driving`);
  }
  return urls;
}
