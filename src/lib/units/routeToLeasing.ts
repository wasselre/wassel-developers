/**
 * «تحويل لفريق التأجير»: a person in Sales sends a renting enquiry to Property Management by hand, from a chat or
 * a client's record (docs/shared-unit.md, Inquiries; migration 20261218800000). The database checks the key
 * (Sales `clients.route_rent`), that the company has Property Management, and that the chat or client is one the
 * person sees; this module is the typed door and its words. Local QA injects a stand-in through the context.
 */
import { createContext, useContext } from 'react';
import { supabase } from '@/lib/supabase';
import type { StandardLanguage } from '@/components/ui/standard/language';

export type RouteFrom = 'chat' | 'client';

export interface RouteToLeasingApi {
  route: (from: RouteFrom, ref: string, name: string | null, note: string | null) => Promise<{ enquiry_id: string | null; reused?: boolean }>;
}

export const routeToLeasingApi: RouteToLeasingApi = {
  route: async (from, ref, name, note) => {
    if (!supabase) throw new Error('Supabase is not configured');
    const { data, error } = await supabase.rpc('app_inquiry_route_to_leasing', {
      p_from: from, p_ref: ref, p_name: name?.trim() || null, p_note: note?.trim() || null,
    });
    if (error) throw new Error(error.message);
    return (data ?? { enquiry_id: null }) as { enquiry_id: string | null; reused?: boolean };
  },
};

export const RouteToLeasingApiContext = createContext<RouteToLeasingApi>(routeToLeasingApi);
export const useRouteToLeasingApi = () => useContext(RouteToLeasingApiContext);

/** Why nothing was sent, in words the person can act on. */
export function routeRefusalWords(error: unknown, language: StandardLanguage): string {
  const message = error instanceof Error ? error.message : String(error ?? '');
  const code = /^([a-z_]+):/.exec(message)?.[1] ?? '';
  const words: Record<string, [string, string]> = {
    sign_in_required: ['سجّل الدخول ثم أعد المحاولة.', 'Sign in, then try again.'],
    permission_required: ['ليست لديك صلاحية تحويل الاستفسارات لفريق التأجير. يمنحها من يدير أدوار المبيعات.', 'You do not have permission to send enquiries to the leasing team. Whoever manages the Sales roles can give it.'],
    no_property_workspace: ['لا توجد لدى الشركة مساحة عمل إدارة الأملاك، فلا يوجد فريق تأجير يستلم الطلب.', 'The company has no Property Management workspace, so there is no leasing team to receive it.'],
    chat_not_found: ['لم نجد هذه المحادثة، أو أنها ليست ضمن ما تراه.', 'This conversation was not found, or it is outside what you can see.'],
    client_out_of_scope: ['هذا العميل ليس ضمن عملائك.', 'This client is not one of yours.'],
    no_phone: ['لا يوجد رقم جوال يتواصل عليه فريق التأجير. أضف الرقم أولاً.', 'There is no phone number the leasing team can reach. Add the number first.'],
    name_required: ['اكتب اسم الشخص ليعرف فريق التأجير بمن يتواصل.', 'Write the person’s name so the leasing team knows who to contact.'],
  };
  const hit = words[code];
  if (hit) return language === 'ar' ? hit[0] : hit[1];
  return language === 'ar' ? 'لم يُرسل شيء. تحقق من الاتصال ثم أعد المحاولة.' : 'Nothing was sent. Check the connection and try again.';
}

/** Said after a send, so a client's activity already open on screen reads its list again (review BW-P3-4). */
export const LEASING_HANDOFF_EVENT = 'wassel:leasing-handoff';
export const announceLeasingHandoff = () => { if (typeof window !== 'undefined') window.dispatchEvent(new Event(LEASING_HANDOFF_EVENT)); };
