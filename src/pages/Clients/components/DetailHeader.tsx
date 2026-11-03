import { useState } from 'react';
import { ArrowLeft, Clock, Activity, CalendarPlus, ListPlus, Compass, FileCog, Archive, ArchiveRestore, Wrench, ChevronDown } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import type { ClientView } from '../lib/clientView';
import { isOverdue } from '../lib/clientView';
import { formatRelative } from '../lib/lifecycleDisplay';
import { HealthBadge, MetaChip, NextActionChip, Chip, VisitRatingStars, Dash } from './clientChips';
import ClientQuickActions from './ClientQuickActions';
import { getFollowUpTypeConfig } from '@/lib/salesProcess/config';
import { serviceOn } from '@/lib/services';

interface DetailHeaderProps {
  view: ClientView;
  isAr: boolean;
  returnTo: string;
  onWhatsApp: () => void;
  onCreateFollowup: () => void;
  onCreateAppointment: () => void;
  onAdvancedView: () => void;
  /** Retire (hide from lists + counts) or un-retire this client. */
  onToggleRetire: () => void;
  /** When set (embedded / modal usage) the Back button calls this instead of
      navigating to `returnTo` — lets the 360 view close an overlay it's in. */
  onBack?: () => void;
  now?: number;
  compact?: boolean;
  canEdit?: boolean;
}

/** Client 360 header — identity, badges, next-action summary, quick actions. */
export default function DetailHeader({ view, isAr, returnTo, onWhatsApp, onCreateFollowup, onCreateAppointment, onAdvancedView, onToggleRetire, onBack, now = Date.now(), compact = false, canEdit = true }: DetailHeaderProps) {
  const navigate = useNavigate();
  const [toolsOpen, setToolsOpen] = useState(false);
  const overdue = isOverdue(view, now);
  const due = formatRelative(view.nextActionDueAt, isAr, now);
  const last = formatRelative(view.lastActivityAt, isAr, now);
  const nextType = getFollowUpTypeConfig(view.nextActionType ?? '');

  return (
    <div className="card p-5">
      <button
        type="button"
        onClick={onBack ?? (() => navigate(returnTo))}
        className="mb-3 inline-flex items-center gap-1 text-sm font-semibold text-terracotta hover:underline"
      >
        <ArrowLeft size={15} className={isAr ? 'rotate-180' : ''} /> {isAr ? 'رجوع' : 'Back'}
      </button>

      <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="truncate text-xl font-extrabold text-chocolate">
              {view.name ?? (isAr ? 'عميل بدون اسم' : 'Unnamed client')}
            </h1>
            {!compact && <HealthBadge value={view.lifecycleHealth} isAr={isAr} />}
            {view.isRetired && <Chip label={isAr ? 'متقاعد' : 'Retired'} color="#9A8E7E" />}
            {!compact && <VisitRatingStars rating={view.latestVisitRating} />}
          </div>

          <div className="mt-1.5 flex flex-wrap items-center gap-2 text-sm text-charcoal/60">
            {view.clientId && (
              <>
                <span className="font-bold text-copper">{view.clientId}</span>
                <span className="text-charcoal/30">•</span>
              </>
            )}
            <span dir="ltr">{view.phone ?? '—'}</span>
            <span className="text-charcoal/30">•</span>
            <span>{view.ownerName ?? (isAr ? 'بدون مستشار' : 'No consultant')}</span>
          </div>

          <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
            <MetaChip label={view.stageLabel} />
            {view.statusLabel && <Chip label={view.statusLabel} color="#6B4226" />}
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-4 text-xs">
            <span className="inline-flex items-center gap-1.5">
              <Clock size={14} className={overdue ? 'text-[#B5462F]' : 'text-charcoal/40'} />
              <span className="text-charcoal/50">{isAr ? 'الإجراء التالي:' : 'Next action:'}</span>
              {nextType ? <Chip label={isAr ? nextType.label_ar : nextType.label_en} color="#B8734F" /> : <NextActionChip value={view.nextActionType} isAr={isAr} />}
              <span className={overdue ? 'font-bold text-[#B5462F]' : 'text-charcoal/70'}>{due ?? <Dash />}</span>
            </span>
            {!compact && <span className="inline-flex items-center gap-1.5">
              <Activity size={14} className="text-charcoal/40" />
              <span className="text-charcoal/50">{isAr ? 'آخر نشاط:' : 'Last activity:'}</span>
              <span className="text-charcoal/70">{last ?? <Dash />}</span>
            </span>}
          </div>
        </div>

        <button
          type="button"
          aria-expanded={toolsOpen}
          aria-controls={`client-tools-${view.id}`}
          onClick={() => setToolsOpen(!toolsOpen)}
          className="inline-flex shrink-0 items-center justify-center gap-2 self-start rounded-lg bg-chocolate px-4 py-2 text-sm font-bold text-white transition hover:opacity-90"
        >
          <Wrench size={16} aria-hidden /> {isAr ? 'الأدوات' : 'Tools'}
          <ChevronDown size={14} aria-hidden className={toolsOpen ? 'rotate-180' : ''} />
        </button>
      </div>

      {toolsOpen && (
        <div id={`client-tools-${view.id}`} role="group" aria-label={isAr ? 'أدوات العميل' : 'Client tools'} onKeyDown={e => { if (e.key === 'Escape') setToolsOpen(false); }} className="mt-4 flex flex-wrap items-center gap-2 border-t border-sand/40 pt-4">
          <ClientQuickActions
            clientId={view.id}
            phone={view.phone}
            nextFollowupId={view.nextFollowupId}
            isAr={isAr}
            variant="header"
            onWhatsApp={onWhatsApp}
            hideOpenClient
          />
          {serviceOn('/api/project-finder') && (
            <button
              type="button"
              onClick={() => navigate(`/model/clients/${view.id}/projects`)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-copper px-3 py-2 text-sm font-bold text-white transition hover:bg-terracotta"
            >
              <Compass size={16} /> {isAr ? 'الباحث عن المشاريع' : 'Find projects'}
            </button>
          )}
          <button
            type="button"
            disabled={!canEdit}
            onClick={onCreateFollowup}
            className="inline-flex items-center gap-1.5 rounded-lg bg-copper/10 px-3 py-2 text-sm font-bold text-copper transition hover:bg-copper/20"
          >
            <ListPlus size={16} /> {isAr ? 'متابعة' : 'Follow-up'}
          </button>
          <button
            type="button"
            disabled={!canEdit}
            onClick={onCreateAppointment}
            className="inline-flex items-center gap-1.5 rounded-lg bg-chocolate/10 px-3 py-2 text-sm font-bold text-chocolate transition hover:bg-chocolate/20"
          >
            <CalendarPlus size={16} /> {isAr ? 'موعد' : 'Appointment'}
          </button>
          <button
            type="button"
            onClick={onAdvancedView}
            title={isAr ? 'فتح نموذج السجل الكامل (تعديل وحذف)' : 'Open the full record form (edit & delete)'}
            className="inline-flex items-center gap-1.5 rounded-lg border border-sand/60 bg-white px-3 py-2 text-sm font-bold text-charcoal/60 transition hover:bg-cream hover:text-charcoal"
          >
            <FileCog size={16} /> {isAr ? 'العرض المتقدم' : 'Advanced view'}
          </button>
          <button
            type="button"
            disabled={!canEdit}
            onClick={onToggleRetire}
            title={
              view.isRetired
                ? isAr ? 'إعادة تنشيط العميل' : 'Un-retire this client'
                : isAr ? 'تقاعد العميل (إخفاؤه من القوائم والأعداد دون حذفه)' : 'Retire this client (hide from lists & counts without deleting)'
            }
            className="inline-flex items-center gap-1.5 rounded-lg border border-sand/60 bg-white px-3 py-2 text-sm font-bold text-charcoal/60 transition hover:bg-cream hover:text-charcoal"
          >
            {view.isRetired ? <ArchiveRestore size={16} /> : <Archive size={16} />}
            {view.isRetired ? (isAr ? 'إعادة تنشيط' : 'Un-retire') : (isAr ? 'تقاعد' : 'Retire')}
          </button>
        </div>
      )}
    </div>
  );
}
