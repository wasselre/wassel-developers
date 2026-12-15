import { useNavigate } from 'react-router-dom';
import type { LucideIcon } from 'lucide-react';
import { EmptyState } from '@/components/ui/standard/States';
import type { StandardIconProps } from '@/components/ui/standard/icons';
import { useStudio } from '../StudioWorkspace';
import { MarketingPageTitle } from '../StandardControls';
import { useCanOpen } from '../workspace/context';
import { WORKSPACE_TABS, type SectionKey } from '../workspace/nav';
import './frame.css';

/**
 * A section of the seven that its area session has not filled yet (owner, 15 December 2026). It says honestly what the
 * section will hold, in the owner's approved words, and never shows a made-up number, row or chart (S1, W6). Where a
 * page that exists today is the real first step, the person may open it; otherwise there is no button to press.
 */
interface Pending {
  message: [string, string];
  holds: [string, string][];
  next?: { to: string; label: [string, string] };
}

const PENDING: Partial<Record<SectionKey, Pending>> = {
  plans: {
    message: ['هنا ستظهر خطط التسويق كلها على خط زمني واحد: السنوية، وإطلاق المشاريع، والموسمية، والشهرية.',
      'Every marketing plan will appear here on one timeline: annual, project launch, seasonal and monthly.'],
    holds: [
      ['كل منشور وكل حملة ينتمي إلى خطة واحدة، وميزانيته تُحسب مرة واحدة.', 'Each post and campaign belongs to one plan, and its budget is counted once.'],
      ['الخطة الشهرية تجمع أعمال الشهر من الخطط الأخرى، وتضيف إليها المحتوى المعتاد.', 'The monthly plan gathers the month’s work from the other plans and adds the regular content.'],
      ['إذا تغيّر تاريخ أو ميزانية، يظهر التغيير في كل مكان تُعرض فيه.', 'A changed date or budget shows everywhere it appears.'],
      ['الذكاء الاصطناعي يقترح الخطط وينبّهك إلى التعارض أو تجاوز الميزانية.', 'The AI suggests plans and warns you about clashes or overspending.'],
    ],
    next: { to: '/m/calendar', label: ['افتح تقويم المحتوى', 'Open the content calendar'] },
  },
  engagement: {
    message: ['هنا ستصلك التعليقات والرسائل من كل حساباتك المتصلة في صندوق واحد.',
      'Comments and messages from every connected account will arrive here in one inbox.'],
    holds: [
      ['ترد على الجميع من مكان واحد.', 'Reply to everyone from one place.'],
      ['ترسل المهتم إلى المبيعات بضغطة واحدة.', 'Send an interested person to Sales in one click.'],
      ['تقرأ تحليلًا لما يقوله الناس عن مشاريعك.', 'Read an analysis of what people say about your projects.'],
      ['محادثات واتساب مكانها مساحة العمل «واتساب».', 'WhatsApp conversations live in the WhatsApp workspace.'],
    ],
    next: { to: '/m/social', label: ['اربط حسابات النشر', 'Connect publishing accounts'] },
  },
  market: {
    message: ['هنا ستتابع منافسيك، وتصلك الفرص التي يلتقطها الوكيل في السوق.',
      'Here you will follow your competitors and receive the opportunities the agent finds in the market.'],
    holds: [
      ['لكل منافس ملف يتتبّع أسعاره ورسائله وإعلاناته مع الوقت.', 'A file for each competitor that tracks its prices, messages and ads over time.'],
      ['كل فرصة يحوّلها الوكيل إلى محتوى جاهز أو حملة أو تعديل في خطة، وتنتظر موافقتك.', 'The agent turns each opportunity into ready content, a campaign or a plan change, waiting for your approval.'],
    ],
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
      <MarketingPageTitle>{text(tab.ar, tab.en)}</MarketingPageTitle>
      {/* Two short cards share one row on a computer (OWNER-UI-RULES 16), one column on a phone. */}
      <div className="mf-pending__body">
        <EmptyState icon={SectionIcon} message={text(...pending.message)}
          action={next ? { label: text(...next.label), onClick: () => navigate(next.to) } : undefined} />
        <section className="mf-pending__holds" aria-labelledby={`mf-holds-${section}`}>
          <h2 id={`mf-holds-${section}`}>{text('ما سيضمّه هذا القسم', 'What this section will hold')}</h2>
          <ul>{pending.holds.map(([a, e]) => <li key={e}>{text(a, e)}</li>)}</ul>
        </section>
      </div>
    </div>
  );
}

export const PlansPage = () => <SectionPending section="plans" />;
export const EngagementPage = () => <SectionPending section="engagement" />;
export const MarketPage = () => <SectionPending section="market" />;
