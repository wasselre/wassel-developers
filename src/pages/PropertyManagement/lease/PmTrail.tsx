/** F2/A2: the breadcrumb above a property record on a computer (phones keep the back button only), with real links. */
import {Fragment} from 'react';
import {Link} from 'react-router-dom';
import {useNarrowScreen} from '@/components/ui/standard/responsive';
import {usePmText} from '../standardPm';
export interface PmCrumb{label:string;href?:string}
export function PmTrail({crumbs}:{crumbs:PmCrumb[]}){
 const {t}=usePmText(),phone=useNarrowScreen();
 if(phone||crumbs.length<2)return null;
 return <nav className="standard-page-top__breadcrumb pm-trail" aria-label={t('المسار','Breadcrumb')}><ol>{crumbs.map((crumb,index)=><Fragment key={crumb.label+index}>{index>0&&<li className="standard-page-top__separator" aria-hidden="true">·</li>}<li>{crumb.href&&index<crumbs.length-1?<Link to={crumb.href}>{crumb.label}</Link>:<span aria-current="page">{crumb.label}</span>}</li></Fragment>)}</ol></nav>;
}
