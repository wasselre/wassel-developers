import { Fragment, type ReactNode } from 'react';
import { navigateOnClick } from './frameLinks';
import { standardDirection, useStandardLanguage } from './language';
import { Num } from './Num';
import type { Navigate } from './useBackWithState';
import './tokens.css';
import './Frame.css';

export interface Crumb {
  label: string;
  /** Leave out for the current page. */
  href?: string;
}

export interface PageTopProps {
  title: ReactNode;
  /** A count beside the title ("العملاء 48", L1.1). */
  count?: number;
  /** A line under the title. */
  subtitle?: ReactNode;
  breadcrumb?: Crumb[];
  /** The one main button of the page, in the title row (L1.2). */
  action?: ReactNode;
  /** Phones show only the title (24 px); breadcrumb and action move out (F2, L1.2). */
  phone?: boolean;
  onNavigate?: Navigate;
}

const TEXT = { ar: { breadcrumb: 'المسار' }, en: { breadcrumb: 'Breadcrumb' } } as const;

/** F2: on a computer, a breadcrumb (14 px) and the page title (28 px) with the title row's main button; no second top bar. */
export function PageTop({ title, count, subtitle, breadcrumb, action, phone = false, onNavigate }: PageTopProps) {
  const language = useStandardLanguage();
  return (
    <header className={`standard-page-top${phone ? ' standard-page-top--phone' : ''}`} dir={standardDirection(language)}>
      {!phone && breadcrumb && breadcrumb.length > 0 && (
        <nav className="standard-page-top__breadcrumb" aria-label={TEXT[language].breadcrumb}>
          <ol>
            {breadcrumb.map((crumb, index) => (
              <Fragment key={`${crumb.label}-${index}`}>
                {index > 0 && <li className="standard-page-top__separator" aria-hidden="true">·</li>}
                <li>
                  {crumb.href
                    ? <a href={crumb.href} onClick={navigateOnClick(crumb.href, onNavigate)}>{crumb.label}</a>
                    : <span aria-current="page">{crumb.label}</span>}
                </li>
              </Fragment>
            ))}
          </ol>
        </nav>
      )}
      <div className="standard-page-top__row">
        <div className="standard-page-top__heading">
          <h1>
            {title}
            {count !== undefined && <> <Num className="standard-page-top__count">{count}</Num></>}
          </h1>
          {subtitle && <p className="standard-page-top__subtitle">{subtitle}</p>}
        </div>
        {!phone && action && <div className="standard-page-top__action">{action}</div>}
      </div>
    </header>
  );
}
