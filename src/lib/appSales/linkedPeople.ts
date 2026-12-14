import { useCallback, useEffect, useState } from 'react';
import { salesRpc } from './client';
import { fullPhone } from './colleagueClient';

/** People linked to a client (migration 20261216125000). A linked person's chat and calls never carry the client. */
export const RELATIONSHIPS = ['wife', 'husband', 'child', 'parent', 'sibling', 'relative', 'friend', 'representative', 'other'] as const;
export type Relationship = (typeof RELATIONSHIPS)[number];

const LABELS: Record<Relationship, [string, string]> = {
  wife: ['زوجة', 'wife'], husband: ['زوج', 'husband'], child: ['ابن أو ابنة', 'son or daughter'], parent: ['أب أو أم', 'father or mother'],
  sibling: ['أخ أو أخت', 'brother or sister'], relative: ['قريب', 'relative'], friend: ['صديق', 'friend'], representative: ['وكيل', 'representative'], other: ['غير ذلك', 'other'],
};
export const relationshipLabel = (value: string, isAr: boolean) => LABELS[value as Relationship]?.[isAr ? 0 : 1] ?? value;

/** One row of the client's section. `own_client_id` only when this person may open that client. */
export interface LinkedPerson { id: string; name: string; phone: string; relationship: Relationship; version: number; has_profile: boolean; own_client_id: string | null }
/** Whose relative a number is. Who may not see the client gets no name of theirs, only the employee they are with. */
export interface LinkedTo {
  person_id: string; name: string; relationship: Relationship; client_id: string; client_name: string | null;
  owner_name_ar: string | null; owner_name_en: string | null; can_open: boolean; has_profile: boolean;
}
/** The client as this reader may know them: their name, or «عميل لدى …». */
export function linkedClientLabel(to: LinkedTo, isAr: boolean): string {
  if (to.client_name) return to.client_name;
  const owner = isAr ? to.owner_name_ar : to.owner_name_en;
  if (owner) return isAr ? `عميل لدى ${owner}` : `a client of ${owner}`;
  return isAr ? 'عميل بلا مسؤول' : 'a client without an owner';
}

const list = <T,>(value: unknown): T[] => (Array.isArray(value) ? value as T[] : []);
/** The migration is not on this company's server yet: the section and the notes stay away. */
export const notThere = (error: unknown) => /could not find the function|does not exist|PGRST202/i.test(error instanceof Error ? error.message : String(error));

export const savePerson = (clientId: string, id: string, data: { name: string; phone: string; relationship: string }, version: number | null) =>
  salesRpc<{ id: string; version: number }>('app_client_person_save', { p_client: clientId, p_id: id, p_data: data, p_version: version });
export const removePerson = (id: string, version: number) => salesRpc<null>('app_client_person_remove', { p_id: id, p_version: version });

export type PeopleState = { status: 'loading' | 'failed' | 'absent' | 'ready'; people: LinkedPerson[] };
export function useClientPeople(clientId: string) {
  const [state, setState] = useState<PeopleState>({ status: 'loading', people: [] });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    salesRpc<LinkedPerson[]>('app_client_people', { p_client: clientId })
      .then((people) => { if (live) setState({ status: 'ready', people: list(people) }); })
      .catch((error) => { if (live) setState((now) => (notThere(error) ? { status: 'absent', people: [] } : { status: now.status === 'ready' ? 'ready' : 'failed', people: now.people })); });
    return () => { live = false; };
  }, [clientId, attempt]);
  const reload = useCallback(() => setAttempt((n) => n + 1), []);
  return { ...state, reload };
}

/** The clients a number is linked to; empty while unknown, for an unknown number, and when the question fails. */
export function useLinkedTo(phone: string | null | undefined, enabled = true): LinkedTo[] {
  const number = enabled && phone ? fullPhone(phone) : null;
  const [found, setFound] = useState<{ number: string; people: LinkedTo[] } | null>(null);
  useEffect(() => {
    if (!number) return undefined;
    let live = true;
    salesRpc<LinkedTo[]>('app_linked_person', { p_phone: number })
      .then((people) => { if (live) setFound({ number, people: list(people) }); })
      .catch(() => undefined);
    return () => { live = false; };
  }, [number]);
  return found && found.number === number ? found.people : NOBODY;
}
const NOBODY: LinkedTo[] = [];

const REASONS: [RegExp, string, string][] = [
  [/own number/, 'هذا رقم العميل نفسه. اكتب رقم الشخص المرتبط به.', "This is the client's own number. Enter the linked person's number."],
  [/already linked/, 'هذا الرقم مرتبط بالعميل من قبل.', 'This number is already linked to the client.'],
  [/version_mismatch|no longer linked/, 'غيّر زميل هذا الشخص قبلك. أغلق النافذة وراجع القائمة.', 'A colleague changed this person before you. Close this window and look at the list.'],
  [/Permission required|cannot see/, 'لا تملك صلاحية تعديل هذا العميل.', 'You do not have permission to change this client.'],
  [/at most 20/, 'لا يمكن ربط أكثر من 20 شخصاً بعميل واحد.', 'A client has at most 20 linked people.'],
  [/complete phone number/, 'اكتب رقم الهاتف كاملاً.', 'Enter the whole phone number.'],
];
/** The number is on this client's list already: the same save again cannot help. */
export const personTaken = (error: unknown) => /already linked/.test(error instanceof Error ? error.message : String(error));
/** The database's reason in the reader's language; null for anything else, which the screen words itself. */
export function personRefusal(error: unknown, isAr: boolean): string | null {
  const message = error instanceof Error ? error.message : String(error);
  const hit = REASONS.find(([words]) => words.test(message));
  return hit ? hit[isAr ? 1 : 2] : null;
}
