/** A unit someone ticked can be sold before they save: say which, in one sentence. `names` are unit titles («وحدة 105»). */
export function soldSentence(titles: string[], isAr: boolean, removed: boolean): string {
  const names = titles.join(isAr ? '، ' : ', ');
  const one = titles.length === 1;
  if (removed) return isAr ? `${names} بيعت بعد اختيارها، فأُزيلت من الاختيار.` : `${names} ${one ? 'was' : 'were'} sold after you chose ${one ? 'it' : 'them'}, so ${one ? 'it is' : 'they are'} no longer chosen.`;
  return isAr ? `${names} مباعة. أزلها من الاختيار.` : `${names} ${one ? 'is' : 'are'} sold. Remove ${one ? 'it' : 'them'} from the choice.`;
}
