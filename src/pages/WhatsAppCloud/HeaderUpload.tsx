// A header file on its way to the company's bucket (design standard P9.3): its progress while it uploads, and, when it
// fails, a plain reason and «إعادة المحاولة» beside the file. Files reach 100 MB (a PDF), so this can take minutes.
import { Button } from '@/components/ui/standard/Button';

export type UploadState = { status: 'uploading'; fraction: number } | { status: 'failed' } | null;

export default function HeaderUpload({ state, name, ar, onRetry }: { state: UploadState; name: string; ar: boolean; onRetry: () => void }) {
  const t = (en: string, arText: string) => (ar ? arText : en);
  if (!state) return null;
  if (state.status === 'uploading') {
    const percent = Math.round(state.fraction * 100);
    return (
      <div className="grid gap-1" role="status">
        <p className="wa-card__line">{t('Uploading', 'جارٍ رفع')} <bdi>{name}</bdi> · <bdi dir="ltr">{percent}%</bdi></p>
        <progress className="wa-tpl__progress" max={100} value={percent} aria-label={t(`Uploading ${name}`, `رفع ${name}`)} />
      </div>
    );
  }
  return (
    <div className="grid gap-2" role="alert">
      <p className="wa-card__line wa-tpl__problem">{t(`${name} did not upload. Check the connection and try again; the file is still chosen.`, `لم يُرفع الملف ${name}. تحقق من الاتصال وأعد المحاولة، فالملف ما زال مختاراً.`)}</p>
      <div><Button tone="secondary" onClick={onRetry}>{t('Try again', 'إعادة المحاولة')}</Button></div>
    </div>
  );
}
