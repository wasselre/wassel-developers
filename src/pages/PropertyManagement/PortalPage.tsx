/** Original private portal roles and RPCs, presented through shared project components. */
import {TaskPageBoundary} from '@/components/ui/standard/TaskPageHost';
import {usePmAuthorityKey} from './designScope';
import {usePmText} from './standardPm';
import {PmPortalWorkspace} from './PmPortalWorkspace';
import './PmPeopleScreens.css';
export default function PortalPage(){const scope=usePmAuthorityKey(),{isAr}=usePmText();return <div className="pp-portal" dir={isAr?'rtl':'ltr'}><TaskPageBoundary key={scope}><PmPortalWorkspace/></TaskPageBoundary></div>;}
