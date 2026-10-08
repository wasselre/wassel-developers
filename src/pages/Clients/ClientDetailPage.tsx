import '@/pages/Sales/sales.css';
import { useEffect, useMemo, useState } from 'react';
import { useParams, useSearchParams, useLocation, useNavigate } from 'react-router-dom';
import { ArrowLeft, LayoutGrid, Clock, Link2 } from 'lucide-react';
import { useAppStore } from '@/stores/appStore';
import { useCanViewRecord, useCanEditRecord } from '@/hooks/usePermission';
import { phoneFieldSlugs } from '@/lib/haberchat/normalize';
import RecordFormPage from '@/pages/Records/RecordFormPage';
import RecordFormModal from '@/pages/Records/components/RecordFormModal';
import { resolveClientView, isGenericMode, allFields, nonEmptyString, type ClientViewCtx } from './lib/clientView';
import { profileDestination, type ProfileTabKey } from './lib/profileNavigation';
import { getEntityFieldText, useRecordTranslationVersion } from '@/lib/recordTranslation/store';
import { useClientWhatsApp } from './lib/useClientWhatsApp';
import DetailHeader from './components/DetailHeader';
import ProfileTab from './components/tabs/ProfileTab';
import ActivityTab from './components/tabs/ActivityTab';
import LinkedRecordsTab from './components/tabs/LinkedRecordsTab';
import { resolveReturnTarget } from '@/lib/navigation/returnOrigin';
import { useClientsHomePath } from '@/lib/navigation/useClientsHomePath';

const TABS = [
  { key: 'profile', label_ar: 'ملف العميل', label_en: 'Profile', icon: LayoutGrid },
  { key: 'activity', label_ar: 'النشاط', label_en: 'Activity', icon: Clock },
  { key: 'linked', label_ar: 'السجلات المرتبطة', label_en: 'Linked records', icon: Link2 },
] as const;

/** Find the slug on `targetModel` that links back to clients (for create prefill). */
function clientLookupSlug(modelId: string | undefined, models: ClientViewCtx['models'], clientsModelId: string): string | null {
  const m = models.find((x) => x.id === modelId);
  if (!m) return null;
  return allFields(m).find((f) => f.type === 'lookup' && f.lookup_model_id === clientsModelId)?.name ?? null;
}

/**
 * Custom Client 360 cockpit — replaces the generic record form for clients.
 *
 * Route usage passes NO props (reads the id from the URL). It can also be
 * embedded as an overlay (e.g. from the WhatsApp chat) by passing `clientId`
 * + `onClose`: the id then comes from the prop and the header's Back button
 * closes the overlay instead of navigating. All embedded behaviour is gated on
 * `onClose` being set, so the route usage is byte-identical.
 */
export default function ClientDetailPage({ clientId, onClose }: { clientId?: string; onClose?: () => void } = {}) {
  const { recordId: routeRecordId } = useParams();
  const recordId = clientId ?? routeRecordId;
  const embedded = !!onClose;
  const location = useLocation();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  const models = useAppStore((s) => s.models);
  const records = useAppStore((s) => s.records);
  const users = useAppStore((s) => s.users);
  const language = useAppStore((s) => s.language);
  const currentUserId = useAppStore((s) => s.currentUserId);
  const addToast = useAppStore((s) => s.addToast);
  const retireClient = useAppStore((s) => s.retireClient);
  const unretireClient = useAppStore((s) => s.unretireClient);
  const isAr = language === 'ar';
  const clientsHome = useClientsHomePath();

  const generic = isGenericMode(searchParams);

  const clientsModel = useMemo(() => models.find((m) => m.name === 'clients') ?? null, [models]);
  const client = useMemo(
    () => (clientsModel ? (records[clientsModel.id] ?? []).find((r) => r.id === recordId) ?? null : null),
    [clientsModel, records, recordId],
  );

  const canView = useCanViewRecord(clientsModel ?? undefined, client ?? undefined);
  const canEdit = useCanEditRecord(clientsModel ?? undefined, client ?? undefined);

  const translationVersion = useRecordTranslationVersion();
  const ctx: ClientViewCtx = useMemo(
    () => ({ models, records, users, language, translate: getEntityFieldText }),
    // translationVersion: re-resolve name/geo/project names as translations hydrate.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [models, records, users, language, translationVersion],
  );
  const view = useMemo(() => (client ? resolveClientView(client, ctx) : null), [client, ctx]);

  const requestedTab = searchParams.get('tab');
  const destination = profileDestination(requestedTab);
  const [activeTab, setActiveTab] = useState<ProfileTabKey>(destination.tab);
  const [section, setSection] = useState(destination.section);
  useEffect(() => {
    const next = profileDestination(requestedTab);
    setActiveTab(next.tab);
    setSection(next.section);
  }, [requestedTab, recordId]);
  useEffect(() => {
    if (activeTab === 'profile' && section) document.getElementById(`profile-${section}`)?.scrollIntoView({ block: 'start' });
  }, [activeTab, section, client?.id]);
  const [showFollowupModal, setShowFollowupModal] = useState(false);
  const [showApptModal, setShowApptModal] = useState(false);
  const { openWhatsApp, whatsAppModals } = useClientWhatsApp();

  // Advanced view (`?generic=1`) — the raw record form, incl. the permission-gated
  // delete button. A slim bar on top routes back to the workspace view.
  if (generic) {
    const backToWorkspace = () => {
      const sp = new URLSearchParams(location.search);
      sp.delete('generic');
      navigate({ pathname: location.pathname, search: sp.toString() });
    };
    return (
      <div>
        <div className="mx-auto max-w-[1500px] px-4 pt-4 sm:px-6">
          <button
            type="button"
            onClick={backToWorkspace}
            className="inline-flex items-center gap-1.5 rounded-lg bg-copper/10 px-3 py-1.5 text-sm font-bold text-copper transition hover:bg-copper/20"
          >
            <ArrowLeft size={15} className={isAr ? 'rotate-180' : ''} />
            {isAr ? 'العودة إلى ملف العميل' : 'Back to client workspace'}
          </button>
        </div>
        <RecordFormPage />
      </div>
    );
  }
  if (!clientsModel) return <div className="p-6 text-terracotta">{isAr ? 'نموذج العملاء غير موجود' : 'Clients model not found'}</div>;
  if (!client || !view) return <div className="p-6 text-terracotta">{isAr ? 'العميل غير موجود' : 'Client not found'}</div>;
  if (!canView) return <div className="p-6 text-terracotta">{isAr ? 'لا تملك صلاحية عرض هذا العميل' : 'You do not have permission to view this client'}</div>;

  const listReturnTo = resolveReturnTarget(new URLSearchParams(location.search).get('returnTo'), clientsHome);

  // Phones for the Call History panel (every phone-type field on the client).
  const phones = phoneFieldSlugs(clientsModel)
    .map((slug) => nonEmptyString(client.data[slug]))
    .filter((p): p is string => !!p);

  const followupsModelId = models.find((m) => m.name === 'followups')?.id;
  const appointmentsModelId = models.find((m) => m.name === 'appointments')?.id;
  const fuClientSlug = clientLookupSlug(followupsModelId, models, clientsModel.id);
  const apptClientSlug = clientLookupSlug(appointmentsModelId, models, clientsModel.id);
  const openFullForm = () => {
    if (embedded) {
      onClose?.();
      navigate(`/model/clients/${client.id}?generic=1`);
      return;
    }
    const sp = new URLSearchParams(location.search);
    sp.set('generic', '1');
    navigate({ pathname: location.pathname, search: sp.toString() });
  };

  return (
    <div className="mx-auto max-w-[1500px] space-y-4 p-4 sm:p-6">
      {whatsAppModals}

      <DetailHeader
        compact
        canEdit={canEdit}
        view={view}
        isAr={isAr}
        returnTo={listReturnTo}
        onBack={embedded ? onClose : undefined}
        onWhatsApp={() => openWhatsApp(client.id, view.phone)}
        onCreateFollowup={() => setShowFollowupModal(true)}
        onCreateAppointment={() => setShowApptModal(true)}
        onToggleRetire={async () => {
          if (view.isRetired) {
            await unretireClient(client.id);
            addToast(isAr ? 'تمت إعادة تنشيط العميل' : 'Client un-retired', 'success');
            return;
          }
          const ok = window.confirm(
            isAr
              ? 'تقاعد هذا العميل؟ سيُخفى من القوائم والأعداد دون حذفه، وسيظهر تلقائيًا إذا راسلنا.'
              : 'Retire this client? They will be hidden from lists and counts (not deleted), and will reappear automatically if they message us.',
          );
          if (!ok) return;
          await retireClient(client.id);
          addToast(isAr ? 'تم تقاعد العميل' : 'Client retired', 'success');
        }}
        onAdvancedView={openFullForm}
      />

      {/* Tab nav */}
      <nav aria-label={isAr ? 'أقسام ملف العميل' : 'Client profile sections'} className="flex gap-1 overflow-x-auto border-b border-sand/40">
        {TABS.map((t) => {
          const Icon = t.icon;
          return (
            <button
              key={t.key}
              type="button"
              aria-current={activeTab === t.key ? 'page' : undefined}
              onClick={() => { setActiveTab(t.key); setSection(undefined); }}
              className={`-mb-px inline-flex shrink-0 items-center gap-1.5 border-b-2 px-4 py-2.5 text-sm font-bold transition ${
                activeTab === t.key ? 'border-copper text-copper' : 'border-transparent text-charcoal/50 hover:text-charcoal'
              }`}
            >
              <Icon size={15} />
              {isAr ? t.label_ar : t.label_en}
            </button>
          );
        })}
      </nav>

      <div>
        {activeTab === 'profile' && <ProfileTab client={client} model={clientsModel} view={view} ctx={ctx} isAr={isAr} canEdit={canEdit} section={section} onOpenFullForm={openFullForm} />}
        {activeTab === 'activity' && <ActivityTab key={`${client.id}-${section ?? 'timeline'}`} view={view} ctx={ctx} modelId={clientsModel.id} phones={phones} isAr={isAr} initialSection={section} />}
        {activeTab === 'linked' && <LinkedRecordsTab key={`${client.id}-${section ?? 'records'}`} client={client} isAr={isAr} canEdit={canEdit} section={section} />}
      </div>

      {/* Create follow-up */}
      {showFollowupModal && followupsModelId && (
        <RecordFormModal
          modelId={followupsModelId}
          recordId={null}
          prefill={{
            ...(fuClientSlug ? { [fuClientSlug]: client.id } : {}),
            phone_number: phones[0] ?? '',
            sales_rep: view.ownerId ?? currentUserId ?? null,
          }}
          onClose={() => setShowFollowupModal(false)}
          onSaved={() => {
            setShowFollowupModal(false);
            addToast(isAr ? 'تم إنشاء المتابعة' : 'Follow-up created', 'success');
          }}
        />
      )}

      {/* Create appointment */}
      {showApptModal && appointmentsModelId && (
        <RecordFormModal
          modelId={appointmentsModelId}
          recordId={null}
          prefill={{
            ...(apptClientSlug ? { [apptClientSlug]: client.id } : {}),
            phone_number: phones[0] ?? '',
            sales_rep: view.ownerId ?? currentUserId ?? null,
          }}
          onClose={() => setShowApptModal(false)}
          onSaved={() => {
            setShowApptModal(false);
            addToast(isAr ? 'تم إنشاء الموعد' : 'Appointment created', 'success');
          }}
        />
      )}
    </div>
  );
}
