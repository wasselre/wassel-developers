/** Original Today scope policy and compatibility exports; the shared workspace owns its presentation. */
import {useCan} from '@/lib/access/useAccess';
import type {Scope} from '@/lib/access/types';
import {useAppStore} from '@/stores/appStore';
import {Section,useT} from './parts';
import {PmTodayWorkspace} from './PmTodayWorkspace';
export default function TodayPage(){
 const scope=useCan('property', 'pm.today.view'),administrator=useAppStore(state=>{const user=state.users.find(user=>user.id===state.currentUserId);return Boolean(user?.is_active&&state.profiles.find(profile=>profile.id===user.profile_id)?.is_admin);});
 return <PmTodayWorkspace everyUnit={seesEveryUnit(scope, administrator)}/>;
}

/** Whether app_pm_today counts the units with no manager for this person: pm_scope('pm.today.view') = 'all'. */
export function seesEveryUnit(scope: Scope, administrator: boolean): boolean {
  return administrator || scope === 'all';
}

/** «الاتفاقيات والوحدات»: `unassigned` is null when the person does not see every unit (the count would always be 0). */
export function AgreementsAndUnits({ agreementsEnding, unassigned }: { agreementsEnding: number; unassigned: number | null }) {
  const t = useT();
  return <Section title={t('الاتفاقيات والوحدات', 'Agreements and units')}>
    <p className="text-sm">{t('اتفاقيات تنتهي قريباً', 'Agreements ending soon')}: <strong>{agreementsEnding}</strong>
      {unassigned !== null && <> · {t('وحدات بلا مسؤول', 'Units with no manager')}: <strong>{unassigned}</strong></>}</p>
  </Section>;
}

