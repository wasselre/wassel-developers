/** Original private portal roles and RPCs, presented through shared project components. */
import {TaskPageBoundary} from '@/components/ui/standard/TaskPageHost';
import {usePmAuthorityKey} from './designScope';
import {usePmText} from './standardPm';
import {PmPortalWorkspace} from './PmPortalWorkspace';
export default function PortalPage(){const scope=usePmAuthorityKey(),{isAr}=usePmText();return <div className="mx-auto max-w-3xl p-4" dir={isAr?'rtl':'ltr'}><TaskPageBoundary key={scope}><PmPortalWorkspace/></TaskPageBoundary></div>;}
