import { useMemo, useState } from 'react';

export function collectionPage<T>(items: T[], requestedPage: number, size = 50) {
  const pageSize = Number.isFinite(size) ? Math.max(1, Math.min(100, Math.floor(size))) : 50;
  const pageCount = Math.max(1, Math.ceil(items.length / pageSize));
  const page = Math.max(1, Math.min(pageCount, Number.isFinite(requestedPage) ? Math.floor(requestedPage) : 1));
  const offset = (page - 1) * pageSize;
  return { items: items.slice(offset, offset + pageSize), page, pageSize, pageCount, total: items.length,
    start: items.length ? offset + 1 : 0, end: Math.min(offset + pageSize, items.length) };
}

/** All filtering/sorting happens before this bounded render window. */
export function useCollectionPagination<T>(items: T[], resetKey: string, fixedSize?: number) {
  const [position, setPosition] = useState({ key: resetKey, page: 1 });
  const [size, setSize] = useState(50);
  if (position.key !== resetKey) setPosition({ key: resetKey, page: 1 });
  const requested = position.key === resetKey ? position.page : 1;
  const result = useMemo(() => collectionPage(items, requested, fixedSize ?? size), [items, requested, fixedSize, size]);
  return { ...result, onPageChange: (page: number) => setPosition({ key: resetKey, page }),
    onPageSizeChange: (next: number) => { setSize(next); setPosition({ key: resetKey, page: 1 }); } };
}
