import { ArrowLeft } from 'lucide-react';
import { Link } from 'react-router-dom';
import { linkClass } from './planShared';

export default function PlanBackLink({ to, children }: { to: string; children: string }) {
  return <Link to={to} className={`${linkClass} mb-4 gap-1 text-base`}>
    <ArrowLeft size={20} aria-hidden="true" className="rtl:rotate-180" />
    {children}
  </Link>;
}
