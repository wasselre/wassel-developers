import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Plus, ChevronDown, ChevronUp } from 'lucide-react';
import { useAppStore } from '@/stores/appStore';
import { useModelsPending } from '@/lib/bootReadiness';
import { CLIENT_OPTION_STATUS_META, type ClientOptionStatus } from '@/lib/matching/clientOptions';
import type { AppRecord } from '@/types';
import { Button } from '@/components/ui/standard/Button';
import { StatusChip } from '@/components/ui/standard/Chips';
import { LoadingShapes } from '@/components/ui/standard/States';
import { Num } from '@/components/ui/standard/Num';
import MainProjectInterest from '@/pages/Sales/components/MainProjectInterest';
import AddOptionModal from './AddOptionModal';
import ClientOptionsTab, { OPTION_TONE } from './tabs/ClientOptionsTab';
import { TabCard } from './tabs/tabParts';

/** They land a moment after the first paint (lazyModels.PAINT_DEFERRED_MODEL_NAMES). */
const OPTIONS_MODELS = ['client_property_options'];

function OptionRow({ option, isAr }: { option: AppRecord; isAr: boolean }) {
  const status = String(option.data.status ?? 'suitable') as ClientOptionStatus;
  const meta = CLIENT_OPTION_STATUS_META[status];
  const source = option.data.source_type === 'unit' ? 'units' : option.data.source_type === 'market_listing' ? 'market_listings' : 'all_projects';
  return (
    <li className="client-tab__option-head">
      <div className="client-tab__option-name">
        <Link className="client-tab__link" to={`/model/${source}/${String(option.data.source_id)}`}>{String(option.data.source_name || (isAr ? 'خيار بدون اسم' : 'Unnamed option'))}</Link>
        <p className="client-tab__meta">{option.data.source_type === 'unit' ? (isAr ? 'وحدة' : 'Unit') : option.data.source_type === 'market_listing' ? (isAr ? 'إعلان سوق' : 'Market listing') : (isAr ? 'مشروع' : 'Project')}</p>
      </div>
      <StatusChip tone={OPTION_TONE[status] ?? 'quiet'}>{meta ? isAr ? meta.ar : meta.en : status}</StatusChip>
    </li>
  );
}

/** The client's preferred projects and units on the profile tab, with the full options list one tap away. */
export default function PreferredProjects({ client, isAr, canEdit, openDetails = false }: { client: AppRecord; isAr: boolean; canEdit: boolean; openDetails?: boolean }) {
  const L = (ar: string, en: string) => (isAr ? ar : en);
  const models = useAppStore(s => s.models);
  const records = useAppStore(s => s.records);
  const [adding, setAdding] = useState(false);
  const [showInactive, setShowInactive] = useState(false);
  const [detailed, setDetailed] = useState(openDetails);
  useEffect(() => { if (openDetails) setDetailed(true); }, [openDetails]);
  const model = models.find(m => m.name === 'client_property_options');
  // Options land a moment after the first paint: "loading", never "none saved".
  const optionsPending = useModelsPending(OPTIONS_MODELS);
  const options = model ? (records[model.id] ?? []).filter(r => r.data.client_id === client.id) : [];
  const inactive = options.filter(r => ['eliminated', 'not_interested', 'closed'].includes(String(r.data.status)));
  const visible = options.filter(r => showInactive || !inactive.includes(r));
  const projectsModel = models.find(m => m.name === 'all_projects');
  const mainProject = projectsModel ? (records[projectsModel.id] ?? []).find(r => r.id === client.data.main_project_id) : undefined;
  const mainName = mainProject?.data.project_name ?? mainProject?.data.name_ar ?? mainProject?.data.name_en;
  return (
    <TabCard
      id="profile-options"
      title={L('المشاريع والوحدات المفضلة', 'Preferred projects and units')}
      titleId="client-preferred-title"
      actions={canEdit && model && !optionsPending ? <Button tone="secondary" icon={<Plus />} onClick={() => setAdding(true)}>{L('إضافة مشروع أو وحدة', 'Add project or unit')}</Button> : undefined}
    >
      <p className="client-tab__text">{L('المشروع الرئيسي: ', 'Main project: ')}<strong>{mainName ? String(mainName) : L('غير محدد', 'Not specified')}</strong></p>
      <p className="client-tab__meta">{L('تم العرض تعني أن الخيار عُرض على العميل؛ مهتم تعني أن العميل أبدى اهتمامه.', 'Presented means the option was shown to the client; Interested means the client expressed interest.')}</p>
      {optionsPending ? <LoadingShapes variant="list" rows={2} label={L('جارٍ تحميل الخيارات…', 'Loading options…')} />
        : visible.length && model ? <ul className="client-tab__list client-tab__divided">{visible.map(option => <OptionRow key={option.id} option={option} isAr={isAr} />)}</ul>
          : <p className="client-tab__note">{L('لا توجد خيارات نشطة محفوظة. تظهر هنا المشاريع والوحدات التي نعرضها على العميل.', 'No active options saved. The projects and units we show this client appear here.')}</p>}
      {inactive.length > 0 && (
        <Button tone="quiet" aria-expanded={showInactive} onClick={() => setShowInactive(!showInactive)}>
          {showInactive ? L('إخفاء الخيارات السابقة', 'Hide previous options') : <>{L('الخيارات السابقة', 'Previous options')} (<Num>{inactive.length}</Num>)</>}
        </Button>
      )}
      <div className="client-tab__divider">
        <Button tone="quiet" icon={detailed ? <ChevronUp /> : <ChevronDown />} aria-expanded={detailed} onClick={() => setDetailed(!detailed)}>
          {L('تفاصيل الخيارات وإدارتها', 'Option details and management')}
        </Button>
      </div>
      {detailed && <div className="client-tab"><div data-foreign-part className="client-tab__foreign"><MainProjectInterest client={client} canEdit={canEdit} /></div><ClientOptionsTab client={client} isAr={isAr} canEdit={canEdit} /></div>}
      {adding && <AddOptionModal clientId={client.id} isAr={isAr} onClose={() => setAdding(false)} />}
    </TabCard>
  );
}
