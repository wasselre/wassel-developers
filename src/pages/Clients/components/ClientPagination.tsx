import { CLIENT_PAGE_SIZES } from '../lib/clientPagination';

interface Props {
  page: number; pageSize: number; pageCount: number; total: number; start: number; end: number;
  isAr: boolean; onPageChange: (page: number) => void; onPageSizeChange: (size: number) => void;
  label?: string; perPageLabel?: string;
  hidePageSize?: boolean;
}

export default function ClientPagination({ page, pageSize, pageCount, total, start, end, isAr, onPageChange, onPageSizeChange, label, perPageLabel, hidePageSize }: Props) {
  const button = 'rounded-md border border-sand/70 px-2.5 py-1.5 font-semibold hover:bg-cream disabled:cursor-not-allowed disabled:opacity-40';
  return (
    <nav aria-label={label ?? (isAr ? 'صفحات العملاء' : 'Client pages')} className="flex flex-wrap items-center justify-between gap-3 text-xs text-charcoal/70">
      <span aria-live="polite">{isAr ? `عرض ${start}–${end} من ${total}` : `Showing ${start}–${end} of ${total}`}</span>
      <div className="flex flex-wrap items-center gap-2">
        {!hidePageSize && <label className="flex items-center gap-2">
          {isAr ? 'لكل صفحة' : 'Per page'}
          <select aria-label={perPageLabel ?? (isAr ? 'عملاء لكل صفحة' : 'Clients per page')} value={pageSize} onChange={e => onPageSizeChange(Number(e.target.value))} className="rounded-md border border-sand/70 bg-white px-2 py-1.5">
            {CLIENT_PAGE_SIZES.map(size => <option key={size} value={size}>{size}</option>)}
          </select>
        </label>}
        <button type="button" className={button} disabled={page <= 1} onClick={() => onPageChange(1)}>{isAr ? 'الأولى' : 'First'}</button>
        <button type="button" className={button} disabled={page <= 1} onClick={() => onPageChange(page - 1)}>{isAr ? 'السابق' : 'Previous'}</button>
        <label className="flex items-center gap-1">
          {isAr ? 'صفحة' : 'Page'}
          <input aria-label={isAr ? 'رقم الصفحة' : 'Page number'} type="number" min={1} max={pageCount} value={page} onChange={e => onPageChange(Number(e.target.value))} className="w-16 rounded-md border border-sand/70 bg-white px-2 py-1.5" />
          {isAr ? `من ${pageCount}` : `of ${pageCount}`}
        </label>
        <button type="button" className={button} disabled={page >= pageCount || !total} onClick={() => onPageChange(page + 1)}>{isAr ? 'التالي' : 'Next'}</button>
        <button type="button" className={button} disabled={page >= pageCount || !total} onClick={() => onPageChange(pageCount)}>{isAr ? 'الأخيرة' : 'Last'}</button>
      </div>
    </nav>
  );
}
