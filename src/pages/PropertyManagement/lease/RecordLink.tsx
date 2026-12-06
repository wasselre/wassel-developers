/** A name that opens its record (A2), with a full tap target (44 px on a phone, 40 on a computer). */
import type {ReactNode} from 'react';
import {Link} from 'react-router-dom';
export function RecordLink({to,children}:{to:string;children:ReactNode}){return <Link className="pm-record-link" to={to}>{children}</Link>;}
