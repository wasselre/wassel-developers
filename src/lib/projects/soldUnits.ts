/** A unit someone ticked can be sold before they save: say which, in one sentence. */
export function soldSentence(labels: string[], isAr: boolean, removed: boolean): string {
  const names = labels.join(isAr ? '، ' : ', ');
  const one = labels.length === 1;
  if (removed) return isAr ? `${one ? `الوحدة ${names} بيعت` : `الوحدات ${names} بيعت`} بعد اختيارها، فأُزيلت من الاختيار.` : `${one ? `Unit ${names} was` : `Units ${names} were`} sold after you chose ${one ? 'it' : 'them'}, so ${one ? 'it is' : 'they are'} no longer chosen.`;
  return isAr ? `${one ? `الوحدة ${names} مباعة` : `الوحدات ${names} مباعة`}. أزلها من الاختيار.` : `${one ? `Unit ${names} is` : `Units ${names} are`} sold. Remove ${one ? 'it' : 'them'} from the choice.`;
}
