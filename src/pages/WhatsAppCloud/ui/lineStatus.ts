import type { StatusTone } from '@/components/ui/standard/Chips';

/** A line's state in words and colour, the same for a Wassel line and an official line. */
export function lineStatus(line: { version: number; pairing_enabled: boolean; inbound_enabled?: boolean }, ar: boolean): { tone: StatusTone; text: string } {
  if (line.version === 0) return { tone: 'quiet', text: ar ? 'غير محفوظ' : 'Not saved' };
  if (line.inbound_enabled) return { tone: 'success', text: ar ? 'يعمل' : 'Working' };
  if (line.pairing_enabled) return { tone: 'sand', text: ar ? 'بانتظار الربط' : 'Waiting to link' };
  return { tone: 'quiet', text: ar ? 'متوقف' : 'Paused' };
}
