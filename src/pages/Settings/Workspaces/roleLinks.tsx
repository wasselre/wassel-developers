/**
 * Roles that follow a role in another workspace (migration 20261117900000_brokers_follow_sales.sql): a Brokers twin's
 * members are its Sales role's members, added and removed with it by the database. These lines say so where people
 * give roles, so nobody adds a salesperson twice or wonders why someone appeared in Brokers.
 */
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { loadRoleLinks, type RoleLink, type RoleLinks } from '@/lib/access/client';
import { workspaceSettingsHref } from './workspaceHref';

const EMPTY: RoleLinks = { followed_by: [], follows: [] };

/** The links for this workspace; none while loading or when the read fails (the database still follows). */
export function useRoleLinks(workspaceId: string): RoleLinks {
  const [links, setLinks] = useState<RoleLinks>(EMPTY);
  useEffect(() => {
    let live = true;
    setLinks(EMPTY);
    loadRoleLinks(workspaceId).then((l) => { if (live) setLinks(l ?? EMPTY); }).catch(() => undefined);
    return () => { live = false; };
  }, [workspaceId]);
  return links;
}

const workspaceName = (isAr: boolean, l: RoleLink) => (isAr ? l.workspace_ar : l.workspace_en);
const roleName = (isAr: boolean, l: RoleLink) => (isAr ? l.name_ar : l.name_en);

/** «يُمنح أيضاً دور «…» في الوسطاء» under a role that another workspace's role follows. */
export function FollowedByLine({ isAr, links, roleName: own }: { isAr: boolean; links: RoleLink[]; roleName: string }) {
  if (!links.length) return null;
  return (
    <p className="text-xs text-charcoal/70 mt-1">
      {links.map((l) => (
        <span key={l.follower_id ?? l.role_id} className="block">
          {isAr
            ? <>من يحمل دور «{own}» يُمنح أيضاً دور «{roleName(true, l)}» في {workspaceName(true, l)}، ويُسحب منه معه. <Link className="standard-link text-earth" to={workspaceSettingsHref(l.kind, 'roles')}>أدوار {workspaceName(true, l)}</Link></>
            : <>Whoever holds “{own}” is also given “{roleName(false, l)}” in {workspaceName(false, l)}, and loses it with it. <Link className="standard-link text-earth" to={workspaceSettingsHref(l.kind, 'roles')}>{workspaceName(false, l)} roles</Link></>}
        </span>
      ))}
    </p>
  );
}

/** On a role that follows another workspace's role: who its members are, and where to change them. */
export function FollowsLine({ isAr, link }: { isAr: boolean; link: RoleLink | undefined }) {
  if (!link) return null;
  return (
    <p className="text-xs bg-copper/5 border border-copper/20 text-charcoal rounded-xl px-3 py-2 mb-3">
      {isAr
        ? <>يتبع هذا الدور دور «{roleName(true, link)}» في {workspaceName(true, link)}: يُمنح لمن يُمنح ذلك الدور ويُسحب معه. غيّر أعضاءه من <Link className="standard-link text-earth" to={workspaceSettingsHref(link.kind, 'people')}>أعضاء {workspaceName(true, link)}</Link>.</>
        : <>This role follows “{roleName(false, link)}” in {workspaceName(false, link)}: it is given and taken away with that role. Change its members in <Link className="standard-link text-earth" to={workspaceSettingsHref(link.kind, 'people')}>{workspaceName(false, link)} members</Link>.</>}
    </p>
  );
}
