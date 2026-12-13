import { useEffect, useRef, useState } from 'react';
import { normalizePhone } from '@/lib/phone';
import { salesRpc } from './client';
import type { LinkedTo } from './linkedPeople';

/** Who a typed number's client is with (app_sales_client_with_colleague). Only a colleague's answer carries a name. */
export interface ColleagueClient {
  state: 'incomplete' | 'limit' | 'free' | 'yours' | 'colleague' | 'no_owner' | 'retired';
  owner_name_ar?: string;
  owner_name_en?: string;
  /** The number is free, and a person linked to a client has it; `linked_to` names only clients this person may see. */
  linked?: boolean;
  linked_to?: LinkedTo[];
}
/** The answers that stop a new client: somebody has this number and this person can't open them. */
export type BlockingClient = ColleagueClient & { state: 'colleague' | 'no_owner' | 'retired' };
/** Any client who has this number, this person's own included. */
export type RegisteredClient = ColleagueClient & { state: BlockingClient['state'] | 'yours' };

/** The whole number, or null while it is being typed: the server answers full numbers only, and counts each one. */
export function fullPhone(value: string): string | null {
  const number = normalizePhone(value);
  if (!number) return null;
  return number.startsWith('+966') ? (/^\+9665\d{8}$/.test(number) ? number : null) : /^\+[1-9]\d{9,14}$/.test(number) ? number : null;
}

export function registered(answer: ColleagueClient | null): RegisteredClient | null {
  return answer?.state === 'yours' ? answer as RegisteredClient : blocking(answer);
}

export function blocking(answer: ColleagueClient | null): BlockingClient | null {
  return answer && ['colleague', 'no_owner', 'retired'].includes(answer.state) ? answer as BlockingClient : null;
}

const PAUSE = 600;

/**
 * Asks once the number is whole and the typing has paused; null until it answers or on an older server. `registered`
 * and `blocking` read the answer; a free number may still belong to a person linked to a client (`linked`). A failed question never stops anyone adding a client: the
 * save has its own check.
 */
export function useNumberAnswer(phone: string, enabled = true): ColleagueClient | null {
  const [found, setFound] = useState<{ number: string; answer: ColleagueClient } | null>(null);
  const answers = useRef(new Map<string, ColleagueClient>());
  const number = enabled ? fullPhone(phone) : null;
  useEffect(() => {
    if (!number) return undefined;
    const known = answers.current.get(number);
    if (known) { setFound({ number, answer: known }); return undefined; }
    let live = true;
    const timer = setTimeout(() => {
      salesRpc<ColleagueClient>('app_sales_client_with_colleague', { p_phone: number })
        .then((answer) => {
          if (!answer || typeof answer !== 'object' || !('state' in answer)) return;
          if (answer.state !== 'limit') answers.current.set(number, answer);
          if (live) setFound({ number, answer });
        })
        .catch(() => undefined);
    }, PAUSE);
    return () => { live = false; clearTimeout(timer); };
  }, [number]);
  return found && found.number === number ? found.answer : null;
}

export interface ColleagueVisitResult { status: 'saved'; visit_id: string; told?: 'owner' | 'cover' | 'manager' | null; again?: boolean }
export const saveColleagueVisit = (visitId: string, phone: string, data: Record<string, unknown>) =>
  salesRpc<ColleagueVisitResult>('app_sales_colleague_visit', { p_visit: visitId, p_phone: phone, p_data: data });

export interface OwnerChoice { user_id: string; name_ar: string; name_en: string }
/** The employees a manager may choose as a new client's owner; empty for everyone else. */
export function useOwnerChoices(): OwnerChoice[] {
  const [choices, setChoices] = useState<OwnerChoice[]>([]);
  useEffect(() => {
    let live = true;
    salesRpc<OwnerChoice[]>('app_sales_owner_choices')
      .then((list) => { if (live && Array.isArray(list)) setChoices(list); })
      .catch(() => undefined);
    return () => { live = false; };
  }, []);
  return choices;
}
