/**
 * The line that says work is stuck, with its number agreed: «عنصر واحد متوقف»، «عنصران متوقفان»، «3 عناصر متوقفة»،
 * «11 عنصراً متوقفاً»، «100 عنصر متوقف»; "1 item is blocked", "2 items are blocked".
 */
export function blockedWords(n: number, ar: boolean): string {
  if (!ar) {
    return n === 1 ? '1 item is blocked. Open it to see the reason, reassign or clear the blocker.'
      : `${n} items are blocked. Open them to see the reason, reassign or clear the blocker.`;
  }
  const rest = n % 100;
  const [count, open] = n === 1 ? ['عنصر واحد متوقف', 'افتحه'] : n === 2 ? ['عنصران متوقفان', 'افتحهما']
    : rest >= 3 && rest <= 10 ? [`${n} عناصر متوقفة`, 'افتحها'] : rest >= 11 ? [`${n} عنصراً متوقفاً`, 'افتحها'] : [`${n} عنصر متوقف`, 'افتحها'];
  return `${count}. ${open} لعرض السبب وتغيير المسؤول أو إزالة العائق.`;
}

/** «عنصر واحد»، «عنصران»، «5 عناصر»، «11 عنصراً»، «100 عنصر»; "1 item", "5 items". */
export function itemWords(n: number, ar: boolean, object = false): string {
  if (!ar) return `${n} ${n === 1 ? 'item' : 'items'}`;
  const rest = n % 100;
  if (n === 1) return object ? 'عنصراً واحداً' : 'عنصر واحد';
  if (n === 2) return object ? 'عنصرين' : 'عنصران';
  return `${n} ${rest >= 3 && rest <= 10 ? 'عناصر' : rest >= 11 ? 'عنصراً' : 'عنصر'}`;
}
