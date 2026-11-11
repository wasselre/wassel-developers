import { formatDateHumanAr, formatDateHumanEn } from '@/lib/dateFormat';

export function formatCallingDate(value: string | null, isAr: boolean): string {
  if (!value) return isAr ? 'لم تصل مكالمة بعد' : 'No call received yet';
  return (isAr ? formatDateHumanAr(new Date(value)) : formatDateHumanEn(new Date(value))) || (isAr ? 'الوقت غير معروف' : 'Unknown time');
}

export function formatCallingPhone(value: string | null, isAr: boolean): string {
  if (!value) return isAr ? 'بلا رقم ظاهر' : 'No visible number';
  const digits = value.replace(/\D/g, '');
  if (/^9665\d{8}$/.test(digits)) return `0${digits.slice(3, 5)} ${digits.slice(5, 8)} ${digits.slice(8)}`;
  if (/^05\d{8}$/.test(digits)) return `${digits.slice(0, 3)} ${digits.slice(3, 6)} ${digits.slice(6)}`;
  return value.startsWith('+') ? value.replace(/^(\+\d{3})(\d+)/, '$1 $2') : value;
}

export function formatCallDuration(seconds: number, isAr: boolean): string {
  const minutes = Math.floor(seconds / 60), remaining = seconds % 60;
  if (isAr) {
    const minuteText = minutes === 1 ? 'دقيقة' : minutes === 2 ? 'دقيقتان' : minutes >= 3 && minutes <= 10 ? `${minutes} دقائق` : `${minutes} دقيقة`;
    const secondText = remaining === 1 ? 'ثانية' : remaining === 2 ? 'ثانيتان' : `${remaining} ثانية`;
    return minutes && remaining ? `${minuteText} و${secondText}` : minutes ? minuteText : secondText;
  }
  return [minutes ? `${minutes} min` : '', remaining || !minutes ? `${remaining} sec` : ''].filter(Boolean).join(' ');
}

export function callStatusText(status: string, isAr: boolean): string {
  const labels: Record<string, [string, string]> = {
    completed: ['مكتملة', 'Completed'], missed: ['فائتة', 'Missed'], active: ['جارية', 'Active'], ringing: ['ترن', 'Ringing'],
    no_answer: ['بلا إجابة', 'No answer'], cancelled: ['ملغاة', 'Cancelled'], failed: ['فاشلة', 'Failed'],
    rejected_by_caller: ['رفضها المتصل', 'Rejected by caller'], rejected_by_callee: ['رفضها المستقبل', 'Rejected by recipient'],
  };
  const label = labels[status] ?? ['غير معروفة', 'Unknown'];
  return isAr ? label[0] : label[1];
}
