import { useContext, useLayoutEffect, useRef, useState, type MouseEvent } from 'react';
import { useHref, useNavigate } from 'react-router-dom';
import { StatusChip, type StatusTone } from '@/components/ui/standard/Chips';
import { DataList, type DataColumn } from '@/components/ui/standard/DataList';
import { lateWords } from '@/components/ui/standard/dates';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { approved, openTask, overdue, stepsFor, type Content } from '@/lib/marketingOS/app';
import { useMarketingApi, useMarketingRead } from '../../MarketingFeedback';
import { MarketingFormApiContext } from '../../StudioForms';
import { dateText, ProjectChip, useStudio } from '../../StudioWorkspace';
import { finishedFile, RequestPicture, RequestPictures } from './RequestPicture';

interface Row {
  id: string; c: Content; title: string; project: string; purpose: string; stage: string; tone: StatusTone; owner: string; due: string;
  /** «3 days late», in words (P11.2); empty when it is not. */
  late: string;
  blocked: string;
  [key: string]: unknown;
}

/** The narrowest the table's columns fit in; a tablet beside the side menu has about 510 px. */
const TABLE_WIDTH = 900;

/** The requests as a calm list: late first, then blocked, each with its reason in words; cards on a phone. */
export function RequestsList({ items }: { items: Content[] }) {
  const s = useStudio(), nav = useNavigate(), phone = useNarrowScreen();
  const box = useRef<HTMLDivElement>(null), [tight, setTight] = useState(false);
  useLayoutEffect(() => {
    const node = box.current;
    if (!node) return;
    const measure = () => setTight(node.clientWidth > 0 && node.clientWidth < TABLE_WIDTH);
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const watch = new ResizeObserver(measure);
    watch.observe(node);
    return () => watch.disconnect();
  }, []);
  const narrow = phone || tight;
  const root = useHref('/').replace(/\/$/, '');
  const api = useMarketingApi(useContext(MarketingFormApiContext));
  // Only for the shape a row draws while it has no picture; without it the shape is a plain square.
  const catalog = useMarketingRead(() => api.placements()).data ?? [];
  const now = Date.now();
  const rows = items.map((c): Row => {
    const t = openTask(c, s.data.tasks), step = stepsFor(c, s.data.versions).find((x) => x.key === t?.step_key), ready = approved(c, s.data.tasks);
    const due = t?.due_at ?? c.due_at;
    return {
      id: c.id, c, title: c.title, project: c.project_id ? s.projectName(c.project_id) : s.text('بلا مشروع', 'No project'),
      purpose: c.purpose === 'both' ? s.text('مدفوع + عضوي', 'Paid + organic') : c.purpose === 'paid' ? s.text('مدفوع', 'Paid') : s.text('عضوي', 'Organic'),
      stage: ready ? s.text('معتمد', 'Approved') : step ? (s.ar ? step.label_ar : step.label_en) : t?.step_key ?? s.text('بلا مهمة', 'No open task'),
      tone: ready ? 'success' : t?.blocked ? 'danger' : 'sand',
      owner: s.personName(t?.assignee_user_id ?? null), due: dateText(due, s.ar),
      late: due && overdue(c, s.data.tasks, now) ? lateWords(now - Date.parse(due), s.ar ? 'ar' : 'en') : '',
      blocked: t?.blocked ? t.blocked_reason || s.text('متوقف', 'Blocked') : '',
    };
  });
  const title: DataColumn<Row> = {
    key: 'title', label: s.text('المحتوى', 'Content'), kind: 'text', primary: true, phone: 'title',
    render: ({ c, title }) => (
      <span className="rq-title">
        <RequestPicture fileId={finishedFile(c, s.data)} aspect={catalog.find((p) => c.placements?.includes(p.key))?.aspect} format={c.format} />
        <span className="rq-title__words">
          <span className="rq-title__name" title={title} dir="auto">{title}</span>
          <span className="rq-title__ref"><bdi>{c.ref}</bdi>{c.row_id ? ` · ${s.text('مجموعة منشورات', 'Grouped posts')}` : ''}</span>
        </span>
      </span>
    ),
  };
  const chip: DataColumn<Row> = { key: 'stage', label: s.text('المرحلة', 'Stage'), kind: 'status', phone: 'chip', render: ({ stage, tone }) => <StatusChip tone={tone}>{stage}</StatusChip> };
  // A phone's card is three lines (P13.S9.4): the request; its stage with the lateness, the blocker or else the due date;
  // its project and owner. The purpose is in the opened request.
  const card: DataColumn<Row>[] = [title, chip,
    { key: 'when', label: '', kind: 'text', phone: 'fact', render: ({ due, late, blocked }) => (late || blocked || due === '—' ? null : <>{s.text('الموعد', 'Due')} <span className="rq-due">{due}</span></>) },
    { key: 'who', label: '', kind: 'text', phone: 'fact', render: ({ project, owner }) => <span className="rq-who"><bdi>{project}</bdi> · <bdi>{owner}</bdi></span> },
  ];
  const columns: DataColumn<Row>[] = [
    title,
    { key: 'project', label: s.text('المشروع', 'Project'), kind: 'text', render: ({ c }) => <ProjectChip id={c.project_id} /> },
    { key: 'purpose', label: s.text('الغرض', 'Purpose'), kind: 'text' },
    chip,
    { key: 'owner', label: s.text('المسؤول', 'Owner'), kind: 'text' },
    {
      key: 'due', label: s.text('الموعد', 'Due'), kind: 'text',
      render: ({ due, late }) => <><span className="rq-due">{due}</span>{late && <span className="rq-late">{late}</span>}</>,
    },
  ];
  if (rows.some((row) => row.blocked)) columns.splice(4, 0, {
    key: 'blocked', label: s.text('سبب التوقف', 'Why it is blocked'), kind: 'text',
    render: ({ blocked }) => (blocked ? <span className="rq-why" title={blocked} dir="auto">{blocked}</span> : null),
  });
  // The rows are real links, so one still opens in a new tab; a plain press stays inside the app.
  const open = (event: MouseEvent<HTMLDivElement>) => {
    const link = (event.target as Element).closest('a[data-row-key]');
    if (!link || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    nav(s.href(`/m/content/${link.getAttribute('data-row-key')}`));
  };
  return (
    <RequestPictures>
      <div ref={box} className="rq-list" onClick={open}>
        <DataList cards={tight} rows={rows} columns={narrow ? card : columns} getHref={(row) => `${root}${s.href(`/m/content/${row.id}`)}`} openCue totalShownElsewhere
          lateReason={(row) => [row.late, row.blocked].filter(Boolean).join(' · ') || undefined} lateReasonLine={narrow} autoMore={false} />
      </div>
    </RequestPictures>
  );
}
