/**
 * Settings → Company papers: the library on its company shelf (docs/library.md). Brand kit,
 * templates, licences and the commercial registration, for holders of company_files.view;
 * only holders of company_files.manage add or change them (the database enforces both).
 */
import FilesLibraryPage from '@/pages/Files/FilesLibraryPage';
import { useHas } from '@/lib/access/useAccess';

export default function CompanyFilesPage() {
  const canManage = useHas('technical', 'company_files.manage');
  return (
    <FilesLibraryPage
      basePath="/settings/company-files"
      defaultView="company_papers"
      shelf={{
        titleAr: 'أوراق الشركة',
        titleEn: 'Company papers',
        hintAr: 'الهوية والقوالب والتراخيص والسجل التجاري. الشعار عام، والباقي للموظفين.',
        hintEn: 'Brand kit, templates, licences and commercial registration. The logo is public; the rest is for staff.',
        readOnly: !canManage,
      }}
    />
  );
}
