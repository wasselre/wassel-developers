import { Button } from '@/components/ui/standard/Button';
import { TextField } from '@/components/ui/standard/Field';
/** Original server offsets and page size, with standard controls. */
export default function DashboardPagination({ page, pageCount, total, start, end, isAr, label, onPageChange }: {
  page: number; pageSize: number; pageCount: number; total: number; start: number; end: number; isAr: boolean; label?: string;
  hidePageSize?: boolean; onPageSizeChange: (size: number) => void; onPageChange: (page: number) => void;
}) {
  return <nav aria-label={label ?? (isAr ? 'صفحات العملاء' : 'Client pages')} className="dashboard-stack">
    <span aria-live="polite">{isAr ? `عرض ${start}–${end} من ${total}` : `Showing ${start}–${end} of ${total}`}</span>
    <div className="dashboard-actions">
      <Button tone="secondary" disabled={page <= 1} onClick={() => onPageChange(1)}>{isAr ? 'الأولى' : 'First'}</Button>
      <Button tone="secondary" disabled={page <= 1} onClick={() => onPageChange(page - 1)}>{isAr ? 'السابق' : 'Previous'}</Button>
      <div className="dashboard-page-number"><TextField label={isAr ? 'رقم الصفحة' : 'Page number'} type="number" min={1} max={pageCount} value={String(page)} onChange={(value) => { if (value) onPageChange(Number(value)); }} hint={isAr ? `من ${pageCount}` : `of ${pageCount}`} /></div>
      <Button tone="secondary" disabled={page >= pageCount || !total} onClick={() => onPageChange(page + 1)}>{isAr ? 'التالي' : 'Next'}</Button>
      <Button tone="secondary" disabled={page >= pageCount || !total} onClick={() => onPageChange(pageCount)}>{isAr ? 'الأخيرة' : 'Last'}</Button>
    </div>
  </nav>;
}
