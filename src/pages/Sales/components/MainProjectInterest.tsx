import { useEffect, useRef, useState } from 'react';
import { Check } from 'lucide-react';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { SearchPicker, type SearchOption } from '@/components/ui/standard/SearchPicker';
import { userFacingMessage } from '@/components/ui/standard/UserFacingError';
import { useAppStore } from '@/stores/appStore';
import type { AppRecord } from '@/types';
import './MainProjectInterest.css';

/*
 * The client's main project, chosen in the chat header and on the client page. Saad's drop-down list (21 Dec 2026):
 * never the browser's own list; more than 7 choices open our search picker (P4.2, P4.4) with recent choices first; the
 * choice is always written in the box (P4.5); the save shows on the field, not in a toast, and a failure says what to do
 * beside it (P5.3).
 */
type Saved = { kind: 'saving' } | { kind: 'saved' } | { kind: 'queued' } | { kind: 'failed'; attempt: number; message: string; id: string };

const projectName = (project: AppRecord) => String(project.data.project_name ?? project.data.name_ar ?? project.data.name_en ?? project.id);

export default function MainProjectInterest({ client, canEdit, fixedToScreen = false }: {
    client: AppRecord;
    canEdit: boolean;
    /** The chat: its header and side panel are scrolling columns above the composer, so the open list is drawn on
     *  the screen and never cut off (live on TEST at 1366x768, 21 Dec 2026). The client page keeps the anchored card. */
    fixedToScreen?: boolean;
}) {
    const { models, records, language, saveRecord } = useAppStore();
    const isAr = language === 'ar';
    const [state, setState] = useState<Saved | null>(null);
    const attempts = useRef(0);
    const projects = models.filter(m => m.name === 'all_projects').flatMap(m => records[m.id] ?? []);
    const options: SearchOption[] = projects.map(project => ({
        value: project.id,
        label: projectName(project),
        keywords: [project.data.name_ar, project.data.name_en, project.data.city, project.data.district].filter(Boolean).join(' '),
    }));
    const current = String(client.data.main_project_id ?? '');

    // «تم الحفظ» stays for 2 seconds (P5.1), then the written choice is the proof.
    useEffect(() => {
        if (state?.kind !== 'saved') return;
        const timer = window.setTimeout(() => setState(null), 2000);
        return () => window.clearTimeout(timer);
    }, [state]);

    const save = async (id: string) => {
        setState({ kind: 'saving' });
        try {
            const result = await saveRecord({ ...client, data: { ...client.data, main_project_id: id || null } }, { expectedVersion: client.version ?? null });
            if (result.status === 'saved') setState({ kind: 'saved' });
            else if (result.status === 'queued') setState({ kind: 'queued' });
            // Refused (someone changed the client meanwhile): said beside the field, never as «تم الحفظ».
            else throw new Error(`main project save ${result.status}`);
        }
        catch (reason) {
            setState({
                kind: 'failed',
                id,
                attempt: ++attempts.current,
                message: userFacingMessage(reason, isAr
                    ? 'لم يُحفظ المشروع الرئيسي. حدّث الصفحة ثم اختره مرة أخرى.'
                    : 'The main project was not saved. Refresh the page, then choose it again.'),
            });
            throw reason;
        }
    };

    const ambiguous = client.data.project_interest_state === 'ambiguous';
    const candidates = ambiguous && Array.isArray(client.data.project_candidates)
        ? projects.filter(p => (client.data.project_candidates as unknown[]).includes(p.id)).map(projectName)
        : [];

    return <div className="app-project-interest main-project-interest">
        <SearchPicker
            label={isAr ? 'المشروع الرئيسي' : 'Main project interest'}
            options={options}
            value={current}
            valueLabel={isAr ? 'مشروع غير متاح لك' : 'A project you cannot see'}
            placeholder={isAr ? 'لم يُحدَّد بعد — يحتاج مراجعة' : 'Not chosen yet — needs review'}
            searchPlaceholder={isAr ? 'ابحث باسم المشروع' : 'Search by project name'}
            recentKey="main-project"
            fixedToScreen={fixedToScreen}
            disabled={!canEdit || state?.kind === 'saving'}
            onChange={(id) => { if (id !== current) void save(id).catch(() => undefined); }}
        />
        <p className="main-project-interest__status" role="status">
            {state?.kind === 'saving' && (isAr ? 'جارٍ الحفظ…' : 'Saving…')}
            {state?.kind === 'saved' && <><Check aria-hidden="true" />{isAr ? 'تم الحفظ' : 'Saved'}</>}
            {state?.kind === 'queued' && (isAr ? 'حُفظ على هذا الجهاز؛ التوزيع ينتظر المزامنة.' : 'Saved on this device; routing waits for sync.')}
        </p>
        {state?.kind === 'failed' && <FailureBanner
            message={state.message}
            attempt={state.attempt}
            onRetry={() => save(state.id)}
            onClose={() => setState(null)}
        />}
        {ambiguous && <small>{isAr ? 'الإشارات الحالية: ' : 'Current signals: '}{candidates.join(' · ')}</small>}
        {ambiguous && <span className="app-chip">{isAr ? 'إشارات متعارضة — اختر صراحة' : 'Conflicting signals — explicit choice required'}</span>}
        {!!client.data.original_campaign_id && <small>{isAr ? 'الحملة الأصلية: ' : 'Original campaign: '}{String(client.data.original_campaign_id)}</small>}
    </div>;
}
