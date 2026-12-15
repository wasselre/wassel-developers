import { useNavigate } from 'react-router-dom';
import type { LucideIcon } from 'lucide-react';
import { EmptyState } from '@/components/ui/standard/States';
import type { StandardIconProps } from '@/components/ui/standard/icons';
import { useStudio } from '../StudioWorkspace';
import { useCanOpen } from '../workspace/context';
import { WORKSPACE_TABS, type SectionKey } from '../workspace/nav';
import './frame.css';

/**
 * A section of the seven that its area session has not filled yet (owner, 15 December 2026). One line says honestly what
 * the section will hold (OWNER-UI-RULES 16: an empty section is one line), and it never shows a made-up number, row or
 * chart (S1, W6). Where a page that exists today is the real first step, the person may open it; otherwise there is no
 * button to press. The section's name is already in the bar's picker, so the page's heading is for screen readers only
 * (P13.F3).
 */
interface Pending {
  message: [string, string];
  next?: { to: string; label: [string, string] };
}

const PENDING: Partial<Record<SectionKey, Pending>> = {
  plans: {
    message: ['هنا ستظهر خطط التسويق كلها على خط زمني واحد: السنوية، وخطط إطلاق المشاريع، والموسمية، والشهرية.',
      'Every marketing plan will appear here on one timeline: annual, project launch, seasonal and monthly.'],
    next: { to: '/m/calendar', label: ['افتح تقويم المحتوى', 'Open the content calendar'] },
  },
  engagement: {
    message: ['هنا ستصلك التعليقات والرسائل من كل حساباتك المتصلة في صندوق واحد.',
      'Comments and messages from every connected account will arrive here in one inbox.'],
    next: { to: '/m/social', label: ['اربط حسابات النشر', 'Connect publishing accounts'] },
  },
  market: {
    message: ['هنا ستتابع منافسيك، وتصلك الفرص التي يلتقطها الوكيل في السوق.',
      'Here you will follow your competitors and receive the opportunities the agent finds in the market.'],
    next: { to: '/m/competitors', label: ['افتح رصد المنافسين', 'Open competitor watch'] },
  },
};

export function SectionPending({ section }: { section: SectionKey }) {
  const { text } = useStudio();
  const canOpen = useCanOpen();
  const navigate = useNavigate();
  const tab = WORKSPACE_TABS.find((t) => t.key === section)!;
  const pending = PENDING[section]!;
  const Icon: LucideIcon = tab.Icon;
  const SectionIcon = (props: StandardIconProps) => <Icon {...props} aria-hidden="true" focusable="false" />;
  const next = pending.next && canOpen(pending.next.to) ? pending.next : undefined;
  return (
    <div className="mw-page mf-pending">
      <h1 className="standard-visually-hidden">{text(tab.ar, tab.en)}</h1>
      <EmptyState icon={SectionIcon} message={text(...pending.message)}
        action={next ? { label: text(...next.label), onClick: () => navigate(next.to) } : undefined} />
    </div>
  );
}

export const PlansPage = () => <SectionPending section="plans" />;
export const EngagementPage = () => <SectionPending section="engagement" />;
export const MarketPage = () => <SectionPending section="market" />;
