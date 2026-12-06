/** A name that opens its record (A2), with a full tap target (44 px on a phone, 40 on a computer). */
import type {ReactNode} from 'react';
import {Link} from 'react-router-dom';
import {useFromState} from './returnTo';
/** Passes this page as `state.from`, so the record it opens can return here on Close or Back. */
export function RecordLink({to,children}:{to:string;children:ReactNode}){const from=useFromState();return <Link className="pm-record-link" to={to} state={from}>{children}</Link>;}
