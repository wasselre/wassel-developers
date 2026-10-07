import ClientPagination from '@/pages/Clients/components/ClientPagination';
import type { useCollectionPagination } from '@/lib/records/useCollectionPagination';

export default function CollectionPager({ pagination, isAr, compact = false }: {
  pagination: ReturnType<typeof useCollectionPagination>; isAr: boolean; compact?: boolean;
}) {
  return <ClientPagination {...pagination} isAr={isAr}
    label={isAr ? 'صفحات النتائج' : 'Results pages'}
    perPageLabel={isAr ? 'نتائج لكل صفحة' : 'Results per page'} hidePageSize={compact} />;
}
