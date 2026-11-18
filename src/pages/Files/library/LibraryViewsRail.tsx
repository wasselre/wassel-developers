/**
 * The library's fixed views. Shelves are stored queries in code; saved-view rows
 * are deliberately neither loaded nor shown (docs/library.md).
 */
import { useTranslation } from 'react-i18next';
import {
  Building2, Hourglass, AlarmClock, Bookmark, Clock, FolderOpen, Megaphone, Unlink, User as UserIcon, type LucideIcon,
} from 'lucide-react';
import { useAppStore } from '@/stores/appStore';
import { SYSTEM_VIEWS, type SystemView } from '@/lib/files/views';

const ICONS: Record<SystemView['icon'], LucideIcon> = {
  unlink: Unlink,
  clock: Clock,
  user: UserIcon,
  folder: FolderOpen,
  megaphone: Megaphone,
  alarm: AlarmClock,
  hourglass: Hourglass,
  building: Building2,
};

interface Props {
  activeView: string | null;
  onOpenSystem: (key: string) => void;
}

export default function LibraryViewsRail({ activeView, onOpenSystem }: Props) {
  const { t } = useTranslation();
  const isAr = useAppStore((s) => s.language === 'ar');
  const currentUserId = useAppStore((s) => s.currentUserId);

  const itemClass = (active: boolean) =>
    `w-full min-h-(--standard-tap-phone) md:min-h-(--standard-tap-computer) flex items-center gap-2.5 px-3 py-2 rounded-xl text-sm text-start transition-colors ${
      active ? 'bg-(--standard-cream) text-charcoal font-bold' : 'text-charcoal/70 hover:bg-cream'
    }`;

  return (
    <nav aria-label={t('files.library.views')}>
      <h2 className="px-3 mb-1.5 text-[10px] font-bold uppercase tracking-widest text-charcoal/35">
        {t('files.library.views')}
      </h2>
      <button
        type="button"
        onClick={() => onOpenSystem('')}
        className={itemClass(activeView === null || activeView === '')}
      >
        <Bookmark size={15} aria-hidden />
        <span className="flex-1 truncate">{t('files.library.all_files')}</span>
      </button>
      {SYSTEM_VIEWS.map((v) => {
        const Icon = ICONS[v.icon];
        if (v.requiresUser && !currentUserId) return null;
        return (
          <button
            key={v.key}
            type="button"
            onClick={() => onOpenSystem(v.key)}
            className={itemClass(activeView === v.key)}
            title={isAr ? v.hint_ar : v.hint_en}
          >
            <Icon size={15} aria-hidden />
            <span className="flex-1 truncate" dir="auto">{isAr ? v.label_ar : v.label_en}</span>
          </button>
        );
      })}
    </nav>
  );
}
