import { useMemo, useState } from 'react';

export const CLIENT_PAGE_SIZES = [25, 50, 100] as const;
export const DEFAULT_CLIENT_PAGE_SIZE = 50;

/** Slice only after filtering/sorting the entire result set. */
export function clientPage<T>(items: T[], requestedPage: number, requestedSize: number) {
  const pageSize = CLIENT_PAGE_SIZES.includes(requestedSize as 25 | 50 | 100) ? requestedSize : DEFAULT_CLIENT_PAGE_SIZE;
  const pageCount = Math.max(1, Math.ceil(items.length / pageSize));
  const page = Math.max(1, Math.min(pageCount, Number.isFinite(requestedPage) ? Math.floor(requestedPage) : 1));
  const offset = (page - 1) * pageSize;
  return { items: items.slice(offset, offset + pageSize), page, pageSize, pageCount, total: items.length,
    start: items.length ? offset + 1 : 0, end: Math.min(offset + pageSize, items.length) };
}

/** A new filter/view/scope starts at page one, without a stale-page render. */
export function useClientPagination<T>(items: T[], resetKey: string) {
  const [position, setPosition] = useState({ key: resetKey, page: 1 });
  const [pageSize, setPageSize] = useState(DEFAULT_CLIENT_PAGE_SIZE);
  // Record the new key too: otherwise clearing a search could resurrect the
  // old page from before the search. The guard also avoids an effect/flash.
  if (position.key !== resetKey) setPosition({ key: resetKey, page: 1 });
  const requestedPage = position.key === resetKey ? position.page : 1;
  const result = useMemo(() => clientPage(items, requestedPage, pageSize), [items, requestedPage, pageSize]);
  return { ...result, onPageChange: (page: number) => setPosition({ key: resetKey, page }),
    onPageSizeChange: (size: number) => { setPageSize(size); setPosition({ key: resetKey, page: 1 }); } };
}
