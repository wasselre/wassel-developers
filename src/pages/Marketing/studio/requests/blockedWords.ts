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
