/**
 * The client picker's place at the top of every Marketing page (APPROVED-STRUCTURE.md, "Agencies").
 *
 * Agreed between the frame (mkt-frame) and the client layer (mkt-clients) on 15 December 2026: the Marketing shell
 * draws this first in its tools row, before the project filter, in the same 40 px row. It renders nothing for a
 * company with no agency clients; with clients it is a compact SearchPicker labelled «العميل», whose first choice is
 * «كل العملاء», and the chosen client is the address's ?client=, which the shell carries to every section link as it
 * carries ?project=. mkt-clients owns this file's body.
 */
import { ClientPicker } from '../clients/ClientPicker';

export function ClientPickerSlot(): JSX.Element | null {
  return <ClientPicker />;
}
