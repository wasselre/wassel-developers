/**
 * Retired: Content Intelligence read the legacy marketing-intelligence tables
 * (mkt_content_media and related), which were archived to alkhoyool_archive
 * (docs/workspaces-access.md). The previous page is in Git history; restore it
 * together with those tables if the capability returns.
 */
import BackToSettings from './components/BackToSettings';
import { useAppStore } from '@/stores/appStore';

export default function ContentIntelligencePage() {
  const isAr = useAppStore((s) => s.language === 'ar');
  return (
    <div className="max-w-3xl">
      <BackToSettings />
      <h1 className="text-2xl font-bold text-chocolate mb-2">{isAr ? 'ذكاء المحتوى' : 'Content Intelligence'}</h1>
      <p role="status" className="text-sm text-charcoal/60 bg-white border border-sand/60 rounded-2xl p-5">
        {isAr
          ? 'تم إيقاف هذه الأداة. بياناتها القديمة محفوظة في الأرشيف ولم تُحذف.'
          : 'This tool has been retired. Its old data is kept in the archive, not deleted.'}
      </p>
    </div>
  );
}
