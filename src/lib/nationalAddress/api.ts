/**
 * The browser's side of National Address verification (docs/national-address.md): read the saved address under the
 * person's own access, and ask /api/national-address to check numbers with Saudi Post. Local previews inject
 * stand-ins through NationalAddressApiContext.
 */
import { createContext } from 'react';
import { supabase } from '@/lib/supabase';
import { UserFacingError } from '@/components/ui/standard/UserFacingError';
import type { NationalAddressNumbers, NationalAddressResult, SavedNationalAddress } from './numbers';

export const NATIONAL_ADDRESS_PATH = '/api/national-address';
export type NationalAddressTarget = 'client' | 'building';

/** A refusal in plain words; `problems` names the numbers to correct when the server found any. */
export class NationalAddressError extends UserFacingError {
  readonly problems: Partial<Record<keyof NationalAddressNumbers, string>>;
  /** The person cannot reach this buyer or building (403 / 404): a retry will not help. */
  readonly noAccess: boolean;
  /** Trying again now can help (a busy or unreachable service); otherwise the screen offers no retry. */
  readonly retryable: boolean;
  constructor(message: string, problems: Partial<Record<keyof NationalAddressNumbers, string>> = {}, noAccess = false, retryable = false) {
    super(message);
    this.name = 'NationalAddressError';
    this.problems = problems;
    this.noAccess = noAccess;
    this.retryable = retryable;
  }
}

export interface NationalAddressApi {
  /** Whether this deployment can reach Saudi Post at all. Unknown (no answer) counts as ready: the check says why. */
  ready(target: NationalAddressTarget): Promise<boolean>;
  saved(target: NationalAddressTarget, id: string, isAr: boolean): Promise<SavedNationalAddress | null>;
  verify(target: NationalAddressTarget, id: string, numbers: NationalAddressNumbers, isAr: boolean): Promise<NationalAddressResult>;
}

const say = (isAr: boolean, ar: string, en: string) => (isAr ? ar : en);

/** The database's refusal codes in plain words, naming the buyer or the building. */
export function savedRefusal(error: { message?: string; code?: string }, isAr: boolean, target: NationalAddressTarget | null = null): NationalAddressError {
  const code = /^([a-z][a-z0-9_]*)\s*:/.exec(error.message ?? '')?.[1] ?? '';
  if (code === 'permission_required' || code === 'sign_in_required' || error.code === 'WS403') {
    return new NationalAddressError(say(isAr, 'لا تملك عرض العنوان الوطني هنا. يمنحها مدير مساحة العمل من إعدادات الأدوار.',
      'You cannot see the National Address here. The workspace manager grants it in the roles settings.'), {}, true);
  }
  if (code === 'client_not_found' || code === 'building_not_found' || error.code === 'WS404') {
    const message = target === 'client'
      ? say(isAr, 'هذا المشتري خارج ما تراه، فلا يظهر عنوانه هنا.', 'This buyer is outside what you see, so their address is not shown here.')
      : target === 'building'
        ? say(isAr, 'هذا المبنى خارج ما تراه، فلا يظهر عنوانه هنا.', 'This building is outside what you see, so its address is not shown here.')
        : say(isAr, 'هذا المشتري أو المبنى خارج ما تراه، فلا يظهر عنوانه هنا.', 'This buyer or building is outside what you see, so its address is not shown here.');
    return new NationalAddressError(message, {}, true);
  }
  return new NationalAddressError(say(isAr, 'لم يُقرأ العنوان الوطني الموثّق. لم يتغير شيء. أعد المحاولة.',
    'The verified National Address could not be read. Nothing changed. Try again.'), {}, false, true);
}

async function authHeaders(): Promise<Record<string, string>> {
  if (!supabase) return {};
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  return token ? { Authorization: `Bearer ${token}` } : {};
}

export const nationalAddressApi: NationalAddressApi = {
  async ready(target) {
    try {
      const res = await fetch(`${NATIONAL_ADDRESS_PATH}?view=ready&target=${target}`, {
        headers: await authHeaders(), signal: AbortSignal.timeout(15_000),
      });
      if (!res.ok) return true;
      const json = (await res.json().catch(() => ({}))) as { ready?: unknown };
      return json.ready !== false;
    } catch {
      return true;
    }
  },
  async saved(target, id, isAr) {
    if (!supabase) throw new NationalAddressError(say(isAr, 'لم يُقرأ العنوان: التطبيق غير متصل بقاعدة البيانات.', 'The address was not read: the app has no database connection.'));
    const { data, error } = await supabase.rpc('app_national_address_saved', { p_target: target, p_id: id });
    if (error) throw savedRefusal(error, isAr, target);
    return (data as SavedNationalAddress | null) ?? null;
  },
  async verify(target, id, numbers, isAr) {
    let res: Response;
    try {
      res = await fetch(NATIONAL_ADDRESS_PATH, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(await authHeaders()) },
        body: JSON.stringify({ action: 'verify', target, id, ...numbers, language: isAr ? 'ar' : 'en' }),
        signal: AbortSignal.timeout(40_000),
      });
    } catch {
      throw new NationalAddressError(say(isAr, 'لم نتحقق: انقطع الاتصال. لم يتغير شيء. تحقق من الاتصال ثم أعد المحاولة.',
        'Not checked: the connection failed. Nothing changed. Check the connection and try again.'), {}, false, true);
    }
    const json = (await res.json().catch(() => ({}))) as { result?: NationalAddressResult; error?: string; retryable?: boolean;
      problems?: Partial<Record<keyof NationalAddressNumbers, string>> };
    if (res.ok && json.result) return json.result;
    // Without the server's own words (a gateway's page), only a server-side failure is worth retrying.
    const retryable = typeof json.retryable === 'boolean' ? json.retryable : !json.error && res.status >= 500 && res.status !== 503;
    throw new NationalAddressError(
      json.error || say(isAr, 'لم نتحقق: لم يُكمل الطلب. لم يتغير شيء. أعد المحاولة.', 'Not checked: the request did not complete. Nothing changed. Try again.'),
      json.problems ?? {}, res.status === 403 || res.status === 404, retryable);
  },
};

export const NationalAddressApiContext = createContext<NationalAddressApi>(nationalAddressApi);
