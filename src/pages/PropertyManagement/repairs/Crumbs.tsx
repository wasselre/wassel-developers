/** The path at the top of a record that opens inside its section (F2): earlier steps are links, the last is the page. */
import { Fragment } from 'react';
import { usePmText } from '../standardPm';
import { PmLink } from './links';
import './repairs.css';

export interface PmCrumb { label: string; href?: string; onClick?: () => void }
export function Crumbs({ items }: { items: PmCrumb[] }) {
  const { t } = usePmText();
  return <nav className="pm-repairs__crumbs" aria-label={t('المسار', 'Breadcrumb')}><ol>
    {items.map((item, index) => <Fragment key={item.label + index}>
      {index > 0 && <li aria-hidden="true">›</li>}
      <li>{index === items.length - 1 ? <span aria-current="page">{item.label}</span>
        : item.onClick ? <a className="pm-repairs__link" href={item.href ?? '#'} onClick={(event) => { if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return; event.preventDefault(); item.onClick?.(); }}>{item.label}</a>
        : <PmLink href={item.href}>{item.label}</PmLink>}</li>
    </Fragment>)}
  </ol></nav>;
}
