/**
 * What app_site_public returns (supabase/migrations/20261102900000_company_website.sql).
 * Every field the database may leave out is optional here, and a page shows nothing for
 * it. Content (design, menus, pages, blocks) comes from the published release, or from
 * the drafts in a staff preview; facts (projects, units, prices) are always live.
 */
import type { Block, Bi, PageKind, PageSettings, SiteDraft } from '../../../src/lib/site/blocks.js';
import type { SiteLang, SiteTags } from '../../../src/lib/site/settings.js';

export type { Bi };
export interface Bilingual { ar: string; en: string }
export interface Label { value: string; ar: string; en: string }
export interface NumRange { min: number; max: number }
export interface Place { city?: Bilingual; district?: Bilingual }
/** A row of a table field; detail is a second fact when the row has one (a landmark's distance). */
export interface Row { text: string; group?: string; detail?: string }

export interface Company {
  name_ar: string; name_en: string; legal_name_ar: string; legal_name_en: string;
  logo_path: string | null; primary_color: string; phone: string; email: string;
  address_ar: string; address_en: string; registration: string;
}

export type PriceDisplay = 'unit' | 'range' | 'hidden';

export interface ProjectCard {
  id: string;
  slug: string;
  sort: number;
  published: boolean;
  name: Bilingual;
  summary?: Bilingual;
  seo?: { title_ar?: string; title_en?: string; description_ar?: string; description_en?: string };
  cover?: string;
  place?: Place;
  status?: Label;
  construction?: Label;
  unit_types?: Label[];
  counts: { total: number; available: number; reserved: number; sold: number };
  price?: NumRange;
  area?: NumRange;
  bedrooms?: NumRange;
  price_display: PriceDisplay;
  handover?: string;
  progress?: number;
  updated_at?: string;
}

export type UnitState = 'available' | 'on_hold' | 'reserved' | 'sold' | 'unknown';

export interface Unit {
  id: string;
  ref: string;
  code?: string;
  number?: string;
  model?: string;
  building?: string;
  block?: string;
  type?: Label;
  floor?: Label;
  floor_no?: number;
  bedrooms?: number;
  bathrooms?: number;
  area?: number;
  total_area?: number;
  private_area?: number;
  yard_area?: number;
  balcony_area?: number;
  terrace_area?: number;
  view?: string;
  components?: Label[];
  facade?: Label[];
  state: UnitState;
  price?: number;
  updated_at?: string;
}

/** A unit shown outside its project page (the "available units" block). */
export interface UnitCard extends Unit {
  project: { slug: string; name: Bilingual; cover?: string; place?: Place };
}

export interface PaymentPlan { name?: string; down?: number; during?: number; on_handover?: number; after?: number; schedule?: string }

export interface ProjectDetail extends ProjectCard {
  gallery?: string[];
  location?: { lat: number; lng: number };
  map_url?: string;
  features?: Row[];
  services?: Row[];
  guarantees?: Row[];
  landmarks?: Row[];
  payment?: {
    summary?: string; down_payment?: number; during_construction?: number; on_handover?: number; post_handover_months?: number;
    /** The project's payment plans (payment_plan_schedule): stages in percent. */
    plans?: PaymentPlan[];
  };
  licenses?: { offplan?: string; ad?: string; fal?: string };
  brochure?: string;
  units?: Unit[];
  /** The page's arrangement; absent: the default project page. */
  blocks?: Block[];
}

/** A page of the site as the menus and links know it. */
export interface PageRef {
  id: string;
  kind: PageKind;
  slug: string;
  title: Bilingual;
  settings?: PageSettings;
}

export interface PageDetail extends PageRef {
  seo?: { title_ar?: string; title_en?: string; description_ar?: string; description_en?: string };
  blocks: Block[];
  /** Live units for each "available units" block, by block id. */
  units?: Record<string, UnitCard[]>;
}

export interface SiteStats { projects: number; units: number; available: number; sold: number; delivered: number }

export interface BookingSettings {
  enabled: boolean;
  slot_minutes: number;
  place: Bilingual;
}

export interface SiteFeatures {
  booking: BookingSettings;
  /** off: no reservation requests; request: a request into Sales, an agent sends the reservation link. */
  reservations: 'off' | 'request';
  owners: boolean;
  analytics: boolean;
}

export interface SiteData {
  /** Online: the domains serve the site; offline: a holding page. */
  published: boolean;
  /** The release on show (null: nothing published yet). In a preview: the drafts. */
  release: number | null;
  domains: string[];
  primary_domain: string;
  tags: SiteTags;
  draft: SiteDraft;
  features: SiteFeatures;
  company: Company;
  projects: ProjectCard[];
  pages: PageRef[];
  posts: PageRef[];
  stats: SiteStats;
  updated_at?: string;
}

export interface SitemapData {
  projects: Array<{ slug: string; updated_at?: string; units: Array<{ ref: string; updated_at?: string }> }>;
  pages: Array<{ kind: PageKind; slug: string; updated_at?: string }>;
}

/** document: the file a "download after a form" request unlocked. */
export interface LeadResult { ok: boolean; error?: string; id?: string; duplicate?: boolean; status?: string; document?: string }

export interface Slot { at: string; date: string; time: string; left: number }
export interface SlotsResult { ok: boolean; error?: string; days: Array<{ date: string; slots: Slot[] }> }

export type { SiteLang };
