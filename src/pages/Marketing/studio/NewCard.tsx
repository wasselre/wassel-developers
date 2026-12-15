/** New card: one task with the brief on one side and the phone on the other. It makes a card and saves its brief; it never writes. */
import { useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { SearchPicker } from '@/components/ui/standard/SearchPicker';
import { TaskPage } from '@/components/ui/standard/TaskPage';
import { EMPTY_BRIEF, resolveBrand, type CardBrief } from '@/lib/studioWriter/core';
import { MarketingReadFeedback, useMarketingAction, useMarketingDraft, useMarketingFence, useMarketingWriterApi } from '../MarketingFeedback';
import { useStudio } from '../StudioWorkspace';
import { useLoad } from './common';
import { cleanNewCardDraft, saveNewCard, unsavedBriefState, type NewCardDraft } from './NewCardSave';
import { StudioColumns, type StudioAccount } from './pieces';
import { BriefFields, BriefPhone, Said } from './writerBrief';
import { useMarketingClient } from '@/lib/marketingClients';

export function NewCard({ account, defaultProfile, onClose }: {
  account: StudioAccount;
  /** The profile the server gives a new card, shown as chosen; null while it is not known. */
  defaultProfile: string | null;
  onClose: () => void;
}) {
  const s = useStudio();
  const api = useMarketingWriterApi();
  const nav = useNavigate();
  const fence = useMarketingFence();
  const { busy, bind, feedback } = useMarketingAction();
  const { clientId } = useMarketingClient();
  const profiles = useLoad(() => api.profiles(clientId), [clientId]);
  const brand = useLoad(async () => resolveBrand(await api.brand(), await api.company()));
  const usable = (profiles.data ?? []).filter((p) => p.status === 'approved');
  const ids = usable.map((p) => p.id);
  const versions = useLoad(async () => (ids.length ? api.currentVersions(ids) : []), [ids.join()]);
  const [typed, setTyped, clearTyped] = useMarketingDraft<NewCardDraft>(`writing-new-card:${s.project}`, { project_id: s.project, purpose: 'paid', brief: EMPTY_BRIEF, profileChosen: false },
    { ready: true, canEdit: true, version: '', clean: cleanNewCardDraft });
  const made = useRef<string | null>(null);
  const project = s.data.projects.some((p) => p.id === typed.project_id) ? typed.project_id : s.data.projects[0]?.id ?? '';
  // Until someone picks a profile it is the company's own default, when that one is approved.
  const brief: CardBrief = typed.profileChosen ? typed.brief : { ...typed.brief, writing_profile_id: ids.find((id) => id === defaultProfile) ?? null };
  const set = (patch: Partial<CardBrief>) => setTyped((old) => ({ ...old, brief: { ...old.brief, ...patch }, profileChosen: old.profileChosen || 'writing_profile_id' in patch }));
  const go = bind('new-card', async () => {
    // With no profile on the screen the key is left out, and the card keeps the default the server gave it.
    const { writing_profile_id, ...rest } = brief;
    const { cardId, unsaved } = await saveNewCard(api.act, { project_id: project, purpose: typed.purpose, brief: writing_profile_id ? brief : rest }, made);
    if (!fence.current()) return;
    clearTyped();
    nav(`/m/studio/cards/${cardId}`, unsaved ? { state: unsavedBriefState(unsaved) } : undefined);
  }, undefined, busy || !project);
  return (
    <TaskPage title={s.text('بطاقة جديدة', 'New card')} onClose={onClose} layout="form" closeBlocked={busy}
      help={{ topic: s.text('بطاقة جديدة', 'New card'), content: <p>{s.text('البطاقة منشور واحد: مشروع وهدف وملف كتابة. لا تُكتب الكلمات هنا؛ تبدأ الكتابة عندما تضغط «اكتب» في صفحة البطاقة.', 'A card is one post: a project, a goal and a writing profile. No words are written here; writing starts when you press Write on the card page.')}</p> }}
      primary={{ label: s.text('متابعة إلى الموجز', 'Continue to the brief'), busy, disabledReason: project ? undefined : s.text('أضف مشروعاً أولاً.', 'Add a project first.'), onClick: async () => { await go(); } }}
      secondaryButton={{ label: s.text('إلغاء', 'Cancel'), busy, onClick: onClose }}>
      <div className="wr-page">
        <Said>{feedback}</Said>
        <MarketingReadFeedback reads={[profiles, brand]} />
        <StudioColumns stickySide
          main={<BriefFields brief={brief} purpose={typed.purpose} set={set} setPurpose={(purpose) => setTyped((old) => ({ ...old, purpose }))} goals={brand.data?.goals ?? []} ctas={brand.data?.ctas ?? []}
            profiles={usable} versions={versions.data ?? []} ready={Boolean(profiles.data)} disabled={busy}
            project={<SearchPicker label={s.text('المشروع', 'Project')} noRecent value={project} disabled={busy || !s.data.projects.length}
              options={s.data.projects.map((p) => ({ value: p.id, label: p.project_name }))} onChange={(id) => setTyped((old) => ({ ...old, project_id: id }))} />} />}
          side={<BriefPhone account={account} brief={brief} purpose={typed.purpose} profiles={usable} versions={versions.data} versionsFailed={Boolean(versions.error)} />} />
      </div>
    </TaskPage>
  );
}
