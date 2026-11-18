import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Trash2, UserPlus } from 'lucide-react';
import { Overlay } from '@/components/ui/standard/Overlay';
import { Button } from '@/components/ui/standard/Button';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { EmptyState, FailedState, LoadingShapes } from '@/components/ui/standard/States';
import FilesPick from '../FilesPick';
import { ChoiceButtons } from '@/components/ui/standard/ChoiceButtons';
import type { FileRow, FilePermission, FilePermissionRole, FolderPermission, FolderRow } from '@/types';
import {
  grantFilePermission,
  grantFolderPermission,
  listFilePermissions,
  listFolderPermissions,
  revokeFilePermission,
  revokeFolderPermission,
} from '@/lib/files/client';
import { useAppStore } from '@/stores/appStore';
import { userFacingMessage } from '@/components/ui/standard/UserFacingError';

interface FileTarget { kind: 'file'; row: FileRow }
interface FolderTarget { kind: 'folder'; row: FolderRow }
export type PermissionTarget = FileTarget | FolderTarget;

interface Props {
  target: PermissionTarget | null;
  open: boolean;
  onClose: () => void;
}

export default function PermissionsPanel({ target, open, onClose }: Props) {
  const { t } = useTranslation();
  const isAr = useAppStore((s) => s.language === 'ar');
  const users = useAppStore((s) => s.users);
  const currentUserId = useAppStore((s) => s.currentUserId);

  const [perms, setPerms] = useState<Array<FilePermission | FolderPermission>>([]);
  const [loading, setLoading] = useState(false);
  const [selectedUserId, setSelectedUserId] = useState<string>('');
  const [role, setRole] = useState<FilePermissionRole>('viewer');
  const [submitting, setSubmitting] = useState(false);

  const ownerId =
    target?.kind === 'file' ? target.row.uploaded_by_user_id : target?.row.created_by_user_id;
  const displayName =
    target?.kind === 'file' ? target.row.original_name : target?.row.name ?? '';

  /** Failed loads of the grant list in a row (0 = the list on screen is the server's). */
  const [loadFailure, setLoadFailure] = useState(0);
  /** A grant or removal the server refused: what was asked, so the retry repeats exactly that. */
  const [mutationFailure, setMutationFailure] = useState<
    { kind: 'grant'; userId: string; role: FilePermissionRole; attempt: number; message: string }
    | { kind: 'revoke'; userId: string; attempt: number; message: string }
    | null
  >(null);
  /** The person whose removal is running, so the same row cannot be clicked twice. */
  const [revoking, setRevoking] = useState<string | null>(null);

  /**
   * Which open panel and target an answer belongs to. Closing the panel or switching to another file or folder
   * starts a new session, so a slow answer about the old one (rows, a failure, the end of a busy state) is
   * dropped instead of appearing on the new one. A request already sent is not cancelled: it may still change
   * the old target on the server, which is the change the person asked for.
   */
  const session = useRef(0);
  // Supabase refusals are plain objects: only a message written for people is shown, never "[object Object]".
  const reasonOf = (reason: unknown) => userFacingMessage(reason, isAr ? 'أعد المحاولة، أو اطلب من مسؤول النظام التحقق من صلاحيتك.' : 'Try again, or ask an administrator to check your access.');

  /** Loads the grants; a failure keeps the rows already shown and says so (never "no one has access"). */
  const reload = async () => {
    if (!target) return;
    const mine = session.current;
    setLoading(true);
    try {
      const rows =
        target.kind === 'file'
          ? await listFilePermissions(target.row.id)
          : await listFolderPermissions(target.row.id);
      if (mine !== session.current) return;
      setPerms(rows);
      setLoadFailure(0);
    } catch (reason) {
      if (mine !== session.current) return;
      setLoadFailure((n) => n + 1);
      throw reason;
    } finally {
      if (mine === session.current) setLoading(false);
    }
  };

  useEffect(() => {
    // A new session for every open, close and target: nothing from the previous one is shown or retried here.
    session.current += 1;
    setPerms([]);
    setSelectedUserId('');
    setRole('viewer');
    setLoadFailure(0);
    setMutationFailure(null);
    setLoading(false);
    setSubmitting(false);
    setRevoking(null);
    if (open && target) void reload().catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, target?.kind, target?.row.id]);
  useEffect(() => () => { session.current += 1; }, []);

  const grantedUserIds = useMemo(() => new Set(perms.map((p) => p.user_id)), [perms]);

  const availableUsers = useMemo(
    () =>
      users.filter(
        (u) =>
          u.is_active &&
          u.id !== currentUserId &&
          u.id !== ownerId &&
          !grantedUserIds.has(u.id),
      ),
    [users, currentUserId, ownerId, grantedUserIds],
  );

  // A refused change keeps the chosen person and access and every row, with the reason and a retry of the
  // same change. When the change reached the server but the list then failed to load, that is a load
  // failure, not a refused change: the change is kept and only the list asks to be loaded again.
  const grant = async (userId: string, grantRole: FilePermissionRole) => {
    if (!target || !userId || submitting) return;
    const mine = session.current;
    setSubmitting(true);
    try {
      try {
        if (target.kind === 'file') await grantFilePermission({ fileId: target.row.id, userId, role: grantRole });
        else await grantFolderPermission({ folderId: target.row.id, userId, role: grantRole });
      } catch (reason) {
        if (mine !== session.current) return;
        setMutationFailure((c) => ({ kind: 'grant', userId, role: grantRole, attempt: (c?.attempt ?? 0) + 1, message: reasonOf(reason) }));
        return;
      }
      if (mine !== session.current) return;
      setMutationFailure(null);
      setSelectedUserId('');
      setRole('viewer');
      await reload().catch(() => undefined);
    } finally {
      if (mine === session.current) setSubmitting(false);
    }
  };
  const onGrant = () => grant(selectedUserId, role);

  const onRevoke = async (userId: string) => {
    if (!target || revoking) return;
    const mine = session.current;
    setRevoking(userId);
    try {
      try {
        if (target.kind === 'file') await revokeFilePermission(target.row.id, userId);
        else await revokeFolderPermission(target.row.id, userId);
      } catch (reason) {
        if (mine !== session.current) return;
        setMutationFailure((c) => ({ kind: 'revoke', userId, attempt: (c?.attempt ?? 0) + 1, message: reasonOf(reason) }));
        return;
      }
      if (mine !== session.current) return;
      setMutationFailure(null);
      await reload().catch(() => undefined);
    } finally {
      if (mine === session.current) setRevoking(null);
    }
  };

  if (!target) return null;
  const isFolder = target.kind === 'folder';

  return (
    <Overlay open={open} onClose={onClose} title={t('files.permissions.title', { name: displayName })} size="wide">
      <div className="space-y-5">
        {isFolder && (
          <div className="text-xs px-3 py-2 rounded-lg bg-copper/5 border border-copper/20 text-charcoal/80">
            {t('files.permissions.folder_cascade_note')}
          </div>
        )}

        {/* Add new grant */}
        <div className="flex flex-col sm:flex-row gap-2 items-stretch sm:items-end">
          <div className="flex-1">
            <FilesPick
              label={t('files.permissions.select_user')}
              value={selectedUserId}
              onChange={setSelectedUserId}
              sensitive
              options={availableUsers.map((u) => ({ value: u.id, label: (isAr ? u.name_ar : u.name_en) || u.email }))}
            />
          </div>
          <div>
            <ChoiceButtons
              label={t('files.permissions.role', { defaultValue: isAr ? 'الصلاحية' : 'Access' })}
              value={role}
              onChange={(v) => setRole(v as FilePermissionRole)}
              options={[
                { value: 'viewer', label: t('files.permissions.role_viewer') },
                { value: 'editor', label: t('files.permissions.role_editor') },
                { value: 'owner', label: t('files.permissions.role_owner') },
              ]}
            />
          </div>
          <Button
            icon={<UserPlus aria-hidden />}
            busy={submitting}
            disabledReason={selectedUserId ? undefined : (isAr ? 'اختر شخصاً أولاً.' : 'Choose a person first.')}
            onClick={() => void onGrant()}
          >
            {t('files.permissions.add_user')}
          </Button>
        </div>

        {mutationFailure && (
          <FailureBanner
            attempt={mutationFailure.attempt}
            message={`${mutationFailure.kind === 'grant'
              ? (isAr ? 'لم تُمنح الصلاحية. لم يتغير شيء.' : 'Access was not given. Nothing changed.')
              : (isAr ? 'لم تُسحب الصلاحية. ما زال الوصول كما هو.' : 'Access was not removed. It is unchanged.')} ${mutationFailure.message}`}
            onRetry={() => (mutationFailure.kind === 'grant'
              ? grant(mutationFailure.userId, mutationFailure.role)
              : onRevoke(mutationFailure.userId))}
            onClose={() => setMutationFailure(null)}
          />
        )}

        {/* Existing grants */}
        <div>
          {loadFailure > 0 && (
            <FailedState
              attempt={loadFailure}
              message={isAr ? 'تعذّر تحميل من لديه الوصول. لم يتغير شيء. أعد المحاولة.' : 'Who has access could not be loaded. Nothing changed. Try again.'}
              onRetry={reload}
            />
          )}
          {loading && perms.length === 0 ? (
            <LoadingShapes variant="list" rows={2} label={t('files.permissions.title', { name: displayName })} />
          ) : loadFailure > 0 && perms.length === 0 ? null : perms.length === 0 ? (
            <EmptyState message={t('files.permissions.no_grants')} />
          ) : (
            <ul className="space-y-2">
              {perms.map((perm) => {
                const grantedUser = users.find((u) => u.id === perm.user_id);
                const label = grantedUser
                  ? (isAr ? grantedUser.name_ar : grantedUser.name_en) || grantedUser.email
                  : perm.user_id.slice(0, 8);
                const roleLabel = {
                  viewer: t('files.permissions.role_viewer'),
                  editor: t('files.permissions.role_editor'),
                  owner: t('files.permissions.role_owner'),
                }[perm.role];
                return (
                  <li
                    key={perm.id}
                    className="flex items-center justify-between gap-3 px-3 py-2 rounded-xl border border-sand/40 bg-white"
                  >
                    <div className="min-w-0">
                      <div className="font-bold text-charcoal truncate">{label}</div>
                      <div className="text-xs text-charcoal/40 mt-0.5">{roleLabel}</div>
                    </div>
                    <Button
                      tone="danger"
                      icon={<Trash2 aria-hidden />}
                      busy={revoking === perm.user_id}
                      disabledReason={revoking && revoking !== perm.user_id ? (isAr ? 'جارٍ سحب صلاحية أخرى' : 'Another removal is running') : undefined}
                      aria-label={`${t('common.remove')}: ${label}`}
                      onClick={() => void onRevoke(perm.user_id)}
                    >
                      {t('common.remove')}
                    </Button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </Overlay>
  );
}
