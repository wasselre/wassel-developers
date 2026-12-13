/** Original private portal roles and RPCs, presented through shared project components. */
import {TaskPageBoundary} from '@/components/ui/standard/TaskPageHost';
import {usePmAuthorityKey} from './designScope';
import {usePmText} from './standardPm';
import {PmRoom} from './pmRoom';
import {PmPortalWorkspace} from './PmPortalWorkspace';
export default function PortalPage(){const scope=usePmAuthorityKey(),{isAr}=usePmText();return <div className="pm-portal mx-auto max-w-3xl p-4" dir={isAr?'rtl':'ltr'}><PmRoom least={720}><TaskPageBoundary key={scope}><PmPortalWorkspace/></TaskPageBoundary></PmRoom></div>;}
