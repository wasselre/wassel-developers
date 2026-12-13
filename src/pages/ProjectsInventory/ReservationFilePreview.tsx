import { useAppStore } from '@/stores/appStore';
import './inventoryControls.css';
/** Staff's existing signed URL and original document bytes, inside the shared accessible viewer. */
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { Download, Eye, FileText } from 'lucide-react';
import { Button } from '@/components/ui/standard/Button';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { LoadingShapes } from '@/components/ui/standard/States';
import { Overlay } from '@/components/ui/standard/Overlay';
import ImagePreview from '@/components/ui/ImagePreview';
const PdfViewer = lazy(() => import('@/components/ui/PdfViewer'));
export interface ViewableFile { url: string; mime_type: string }
interface Props { fileId: string; name: string; viewLabel: string; isAr: boolean; note?: string; /** Show the picture itself, big enough to read beside what it proves. */ large?: boolean; view: (fileId: string) => Promise<ViewableFile> }
export default function ReservationFilePreview(props: Props) { const actor = useAppStore((state) => `${state.currentUserId}:${state.authUid ?? ''}`); return <ScopedPreview key={`${actor}:${props.fileId}`} {...props} />; }
function ScopedPreview({ fileId, name, viewLabel, isAr, view, note, large }: Props) {
  const t = (ar: string, en: string) => isAr ? ar : en;
  const [file, setFile] = useState<ViewableFile | null>(null), [failed, setFailed] = useState(false), [attempt, setAttempt] = useState(0), [open, setOpen] = useState(false);
  const mounted = useRef(true), request = useRef(0), scope = useRef(fileId); scope.current = fileId;
  const load = useCallback(async () => {
    const ticket = ++request.current, current = () => mounted.current && scope.current === fileId && request.current === ticket;
    try { const next = await view(fileId); if (!current()) return false; setFile(next); setFailed(false); return true; }
    catch (reason) { if (current()) { if (/42501|401|403|404|permission|denied/i.test(`${(reason as { code?: unknown })?.code ?? ''} ${(reason as { status?: unknown })?.status ?? ''} ${(reason as { message?: unknown })?.message ?? ''}`)) { setFile(null); setOpen(false); } setFailed(true); setAttempt((n) => n + 1); } return false; }
  }, [fileId, view]);
  useEffect(() => { mounted.current = true; void load(); return () => { mounted.current = false; request.current++; }; }, [load]);
  const image = !!file?.mime_type.startsWith('image/'), pdf = file?.mime_type === 'application/pdf';
  return <div className={`inventory-file-preview${large ? ' inventory-file-preview--large' : ''}`}>
    <Button tone="secondary" onClick={() => setOpen(true)} disabled={!file} aria-label={viewLabel}>
      {image ? large ? <img src={file!.url} alt="" /> : <img src={file!.url} alt="" width={48} height={48} style={{ objectFit: 'cover' }} /> : <FileText size={24} aria-hidden />}
    </Button>
    <div className="inventory-file-preview__details"><p>{name}</p>{note && <p className="inventory-metadata">{note}</p>}
      {!file && !failed && <LoadingShapes variant="cards" />}
      {failed && <FailureBanner placement="in-place" message={t('تعذّر فتح الملف. حاول مرة أخرى.', 'The file could not be opened. Try again.')} attempt={attempt}
        onRetry={async () => { if (!await load()) throw new Error('file_read_refused'); }} />}
      {file && <div className="inventory-control-actions"><Button tone="secondary" onClick={() => setOpen(true)} icon={<Eye size={20} />}>{viewLabel}</Button>
        <a href={file.url} download={name} target="_blank" rel="noopener noreferrer" className="standard-button standard-button--secondary"><Download size={20} aria-hidden />{t('تحميل', 'Download')}</a></div>}
    </div>
    {open && file && image && <ImagePreview url={file.url} alt={name} onClose={() => setOpen(false)} />}
    {open && file && !image && (pdf ? <Overlay open size="wide" title={name} onClose={() => setOpen(false)}>
      <div className="inventory-document-viewer"><Suspense fallback={<LoadingShapes variant="cards" />}><PdfViewer url={file.url} isAr={isAr} /></Suspense></div>
    </Overlay> : <OpenOutside url={file.url} onDone={() => setOpen(false)} />)}
  </div>;
}
function OpenOutside({ url, onDone }: { url: string; onDone: () => void }) {
  useEffect(() => { window.open(url, '_blank', 'noopener'); onDone(); }, [url, onDone]);
  return null;
}
