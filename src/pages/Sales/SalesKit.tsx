/**
 * Sales → Sales kit (docs/library.md): per project, what may go to a client today, grouped by
 * purpose. Read-only: sending happens from the conversation as before, and the chat's project
 * picker follows the same label. Opened by sales_kit.view; row security decides every file.
 */
import FilesLibraryPage from '@/pages/Files/FilesLibraryPage';

export default function SalesKit() {
  return (
    <FilesLibraryPage
      basePath="/sales-workspace/kit"
      defaultView="sales_kit"
      shelf={{
        titleAr: 'حقيبة المبيعات',
        titleEn: 'Sales kit',
        hintAr: 'ما يمكن إرساله للعملاء لكل مشروع. اختر مشروعاً من «اختر من جميع المشاريع» لتضييق النتائج، وأرسل من المحادثة كالمعتاد.',
        hintEn: 'What may go to clients, by project. Narrow it to one project with "Pick from All Projects", and send from the conversation as usual.',
        readOnly: true,
      }}
    />
  );
}
