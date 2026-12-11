import { type FormEvent, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';

import apiClient from '../api/client';
import userService from '../api/services/userService';
import StatCard from '../components/StatCard';
import { Badge } from '../components/ui/badge';
import { Button } from '../components/ui/button';
import { Card } from '../components/ui/card';
import { Input } from '../components/ui/input';
import { LoadingState } from '../components/ui/loading-state';
import { Modal } from '../components/ui/modal';
import { Switch } from '../components/ui/switch';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../components/ui/select';
import { decodeJwtPayload } from '../utils/jwtUtils';
import type { LibraryMetadata } from '../settings/libraryTypes';
import UniversityProposalPanel from '../settings/UniversityProposalPanel';
import UniversityPublicationDialog from './UniversityPublicationDialog';
import UniversityLLMSettings from './UniversityLLMSettings';
import UniversityModelUsage from './UniversityModelUsage';

const root = '/api/vinhgpt/admin';
const roles = ['student', 'staff', 'admin'] as const;
const levels = ['public', 'staff_only', 'admin_only'] as const;
const states = ['ready', 'processing', 'failed'] as const;
const services = {
  postgres: 'PostgreSQL',
  redis: 'Redis',
  worker: 'Celery Worker',
} as const;
const pageSize = 25;

type Role = (typeof roles)[number];
type Level = (typeof levels)[number];
type SourceStatus = (typeof states)[number];
type User = {
  user_id: string;
  username: string | null;
  email: string | null;
  role: Role;
  active: boolean;
  gemini_access?: 'none' | 'pending' | 'granted' | 'denied' | 'revoked';
};
type Source = {
  id: string;
  name: string;
  access_level: Level | null;
  status: SourceStatus;
  in_library: boolean | null;
  can_reingest: boolean;
  library_metadata: LibraryMetadata | null;
  type: string | null;
};
type UniversityData = {
  accounts: number;
  questions: number;
  roles: Partial<Record<Role, number>>;
  documents: Partial<Record<SourceStatus, number>>;
  feedback?: Partial<Record<'like' | 'dislike', number>>;
};
type AccountEdit = { user: User; action: 'rename' | 'reset' | 'revoke' };
type ServiceHealth = Record<keyof typeof services, boolean>;

const statusTone = {
  ready: 'success',
  processing: 'info',
  failed: 'destructive',
} as const;

export default function UniversityOverview({ token }: { token: string }) {
  const { t, i18n } = useTranslation();
  const [data, setData] = useState<UniversityData>();
  const [users, setUsers] = useState<User[]>([]);
  const [sources, setSources] = useState<Source[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [accountNotice, setAccountNotice] = useState('');
  const [revision, setRevision] = useState(0);
  const [offset, setOffset] = useState(0);
  const [role, setRole] = useState<Role>('student');
  const [accountQuery, setAccountQuery] = useState('');
  const [roleFilter, setRoleFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [pendingGemini, setPendingGemini] = useState(false);
  const [sourceQuery, setSourceQuery] = useState('');
  const [hasMoreSources, setHasMoreSources] = useState(false);
  const [edit, setEdit] = useState<AccountEdit>();
  const [editError, setEditError] = useState('');
  const [health, setHealth] = useState<ServiceHealth>();
  const [checkingHealth, setCheckingHealth] = useState(false);
  const [healthFailed, setHealthFailed] = useState(false);
  const [publication, setPublication] = useState<Source>();
  const [queuedSource, setQueuedSource] = useState('');
  const actorId = decodeJwtPayload(token)?.sub;
  const number = new Intl.NumberFormat(i18n.resolvedLanguage);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError('');
    const accounts = new URLSearchParams({ q: accountQuery });
    if (roleFilter !== 'all') accounts.set('role', roleFilter);
    if (statusFilter !== 'all') accounts.set('active', statusFilter);
    if (pendingGemini) accounts.set('gemini_access', 'pending');
    const documents = new URLSearchParams({
      q: sourceQuery,
      offset: String(offset),
      limit: String(pageSize),
    });
    Promise.all(
      ['overview', `users?${accounts}`, `sources?${documents}`].map(
        async (path) => {
          const response = await apiClient.get(
            `${root}/${path}`,
            token,
            {},
            controller.signal,
          );
          if (!response.ok) throw new Error('university_admin_load_failed');
          return response.json();
        },
      ),
    )
      .then(([overview, accounts, documents]) => {
        if (controller.signal.aborted) return;
        setData(overview);
        setUsers(accounts.users);
        setSources(documents.sources);
        setHasMoreSources(documents.has_more);
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setError(t('admin.university.loadFailed'));
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [
    accountQuery,
    offset,
    revision,
    roleFilter,
    pendingGemini,
    sourceQuery,
    statusFilter,
    t,
    token,
  ]);

  const save = async (
    send: () => Promise<Response>,
    reportError: (message: string) => void = setError,
  ) => {
    setBusy(true);
    reportError('');
    try {
      const response = await send();
      if (!response.ok) {
        const body = await response.json().catch(() => null);
        reportError(
          typeof body?.message === 'string'
            ? body.message
            : t('admin.university.saveFailed'),
        );
        return false;
      }
      setRevision((value) => value + 1);
      return true;
    } catch {
      reportError(t('admin.university.saveFailed'));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const create = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setAccountNotice('');
    const form = event.currentTarget;
    const values = new FormData(form);
    const success = await save(() =>
      apiClient.post(
        `${root}/users`,
        {
          username: values.get('username'),
          password: values.get('password'),
          role,
        },
        token,
      ),
    );
    if (success) {
      form.reset();
      setAccountNotice(t('admin.copy.account_created'));
    }
  };

  const editAccount = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!edit) return;
    setAccountNotice('');
    const values = new FormData(event.currentTarget);
    const url = `${root}/users/${encodeURIComponent(edit.user.user_id)}`;
    const renaming = edit.action === 'rename';
    if (
      edit.action === 'reset' &&
      values.get('password') !== values.get('confirm')
    ) {
      setEditError(t('auth.local.passwordMismatch'));
      return;
    }
    const success = await save(
      () =>
        edit.action === 'revoke'
          ? apiClient.delete(`${url}/sessions`, token)
          : renaming
            ? apiClient.put(url, { username: values.get('username') }, token)
            : apiClient.put(
                `${url}/password`,
                { password: values.get('password') },
                token,
              ),
      setEditError,
    );
    if (success) {
      setEdit(undefined);
      setAccountNotice(
        t(
          renaming
            ? 'admin.copy.account_renamed'
            : edit.action === 'revoke'
              ? 'admin.copy.local_sessions_revoked'
              : 'admin.copy.password_reset',
        ),
      );
      if (renaming && edit.user.user_id === actorId) window.location.reload();
    }
  };

  async function checkHealth() {
    setCheckingHealth(true);
    setHealthFailed(false);
    try {
      const response: Response = await apiClient.get(`${root}/health`, token);
      if (!response.ok) throw new Error('health_unavailable');
      setHealth(await response.json());
    } catch {
      setHealth(undefined);
      setHealthFailed(true);
    } finally {
      setCheckingHealth(false);
    }
  }

  if (loading && !data) return <LoadingState fill="block" />;

  return (
    <div className="flex flex-col gap-6">
      {error && (
        <p role="alert" className="text-destructive text-sm">
          {error}
        </p>
      )}
      {!data && (
        <Button onClick={() => setRevision((value) => value + 1)}>
          {t('admin.university.retry')}
        </Button>
      )}
      {data && (
        <>
          <div className="flex justify-end">
            <Button
              variant="outline"
              onClick={() => setRevision((value) => value + 1)}
              loading={loading}
            >
              {t('admin.university.refresh')}
            </Button>
          </div>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <StatCard
              label={t('admin.university.accounts')}
              value={number.format(data.accounts)}
            />
            <StatCard
              label={t('admin.university.questions')}
              value={number.format(data.questions)}
            />
            <StatCard
              label={t('admin.university.feedbackPositive')}
              value={number.format(data.feedback?.like ?? 0)}
            />
            <StatCard
              label={t('admin.university.feedbackNegative')}
              value={number.format(data.feedback?.dislike ?? 0)}
            />
            {roles.map((item) => (
              <StatCard
                key={item}
                label={t(`admin.university.role.${item}`)}
                value={number.format(data.roles[item] ?? 0)}
              />
            ))}
            {states.map((item) => (
              <StatCard
                key={item}
                label={t(`admin.university.state.${item}`)}
                value={number.format(data.documents[item] ?? 0)}
              />
            ))}
          </div>
          <Card variant="outline" className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-lg font-semibold">
                {t('admin.university.healthTitle')}
              </h2>
              <Button
                variant="outline"
                loading={checkingHealth}
                onClick={() => void checkHealth()}
              >
                {t('admin.university.healthCheck')}
              </Button>
            </div>
            {healthFailed && (
              <p role="alert">{t('admin.university.loadFailed')}</p>
            )}
            {health && (
              <ul className="flex flex-wrap gap-3" aria-live="polite">
                {(Object.keys(services) as (keyof typeof services)[]).map(
                  (key) => (
                    <li key={key} className="flex items-center gap-2">
                      {services[key]}
                      <Badge variant={health[key] ? 'success' : 'destructive'}>
                        {t(
                          health[key]
                            ? 'admin.university.healthGood'
                            : 'admin.university.healthUnavailable',
                        )}
                      </Badge>
                    </li>
                  ),
                )}
              </ul>
            )}
          </Card>
          <Card variant="outline" className="flex flex-col gap-4">
            <h2 className="text-lg font-semibold">
              {t('admin.university.manageAccounts')}
            </h2>
            <form
              onSubmit={create}
              className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4"
            >
              <Input
                name="username"
                label={t('auth.local.username')}
                autoComplete="off"
                minLength={3}
                maxLength={64}
                required
              />
              <Input
                name="password"
                label={t('auth.local.newPassword')}
                type="password"
                autoComplete="new-password"
                minLength={12}
                maxLength={128}
                required
              />
              <Select
                value={role}
                onValueChange={(value) => setRole(value as Role)}
              >
                <SelectTrigger aria-label={t('admin.university.selectRole')}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {roles.map((item) => (
                    <SelectItem key={item} value={item}>
                      {t(`admin.university.role.${item}`)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Button type="submit" disabled={busy}>
                {t('admin.university.create')}
              </Button>
            </form>
            <label className="flex items-center gap-2 text-sm">
              <Switch
                checked={pendingGemini}
                onCheckedChange={setPendingGemini}
              />
              Pending Gemini requests
            </label>
            <form
              className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4"
              onSubmit={(event) => {
                event.preventDefault();
                setAccountQuery(
                  String(new FormData(event.currentTarget).get('q') ?? ''),
                );
              }}
            >
              <Input
                type="search"
                name="q"
                label={t('admin.university.searchAccounts')}
                maxLength={128}
              />
              <Button type="submit" variant="outline" disabled={loading}>
                {t('admin.university.search')}
              </Button>
              <Select value={roleFilter} onValueChange={setRoleFilter}>
                <SelectTrigger aria-label={t('admin.university.filterRole')}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">
                    {t('admin.university.allRoles')}
                  </SelectItem>
                  {roles.map((item) => (
                    <SelectItem key={item} value={item}>
                      {t(`admin.university.role.${item}`)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Select value={statusFilter} onValueChange={setStatusFilter}>
                <SelectTrigger aria-label={t('admin.university.filterStatus')}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">
                    {t('admin.university.allStatuses')}
                  </SelectItem>
                  <SelectItem value="true">
                    {t('admin.university.active')}
                  </SelectItem>
                  <SelectItem value="false">
                    {t('admin.university.locked')}
                  </SelectItem>
                </SelectContent>
              </Select>
            </form>
            {!loading && users.length === 0 && (
              <p className="text-muted-foreground text-sm">
                {t('admin.university.noAccounts')}
              </p>
            )}
            <p role="status" className="text-muted-foreground text-sm">
              {accountNotice}
            </p>
            <ul className="divide-border divide-y">
              {users.map((user) => {
                const url = `${root}/users/${encodeURIComponent(user.user_id)}`;
                const own = user.user_id === actorId;
                return (
                  <li
                    key={user.user_id}
                    className="grid items-center gap-3 py-3 sm:grid-cols-3"
                  >
                    <div className="flex min-w-0 flex-wrap items-center gap-2">
                      <span className="truncate text-sm">
                        {user.username || user.email || user.user_id}
                      </span>
                      <Badge variant={user.active ? 'success' : 'neutral'}>
                        {t(
                          user.active
                            ? 'admin.university.active'
                            : 'admin.university.locked',
                        )}
                      </Badge>
                    </div>
                    <Select
                      value={user.role}
                      disabled={busy || loading || own || !user.active}
                      onValueChange={(value) =>
                        void save(() =>
                          apiClient.put(`${url}/role`, { role: value }, token),
                        )
                      }
                    >
                      <SelectTrigger
                        aria-label={t('admin.university.selectRole')}
                      >
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {roles.map((item) => (
                          <SelectItem key={item} value={item}>
                            {t(`admin.university.role.${item}`)}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    {user.username && (
                      <div className="flex flex-wrap gap-2">
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={busy || loading}
                          onClick={() => {
                            setEditError('');
                            setEdit({ user, action: 'rename' });
                          }}
                        >
                          {t('admin.university.renameAccount')}
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={busy || loading || own}
                          onClick={() => {
                            setEditError('');
                            setEdit({ user, action: 'reset' });
                          }}
                        >
                          {t('admin.university.resetPassword')}
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={busy || loading || own}
                          onClick={() => {
                            setEditError('');
                            setEdit({ user, action: 'revoke' });
                          }}
                        >
                          {t('admin.university.revokeSessions')}
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={busy || loading || own}
                          onClick={() =>
                            void save(() =>
                              apiClient.put(
                                `${url}/active`,
                                { active: !user.active },
                                token,
                              ),
                            )
                          }
                        >
                          {t(
                            user.active
                              ? 'admin.university.lock'
                              : 'admin.university.unlock',
                          )}
                        </Button>
                      </div>
                    )}
                    {user.active && user.gemini_access && (
                      <div className="flex flex-wrap items-center gap-2">
                        <label className="flex items-center gap-2 text-sm">
                          <Switch
                            checked={user.gemini_access === 'granted'}
                            disabled={busy || loading}
                            onCheckedChange={(checked) =>
                              void save(() =>
                                apiClient.put(
                                  `${root}/llm/access/${encodeURIComponent(user.user_id)}`,
                                  { access: checked ? 'granted' : 'revoked' },
                                  token,
                                ),
                              )
                            }
                          />
                          Gemini
                        </label>
                        <Badge variant="neutral">{user.gemini_access}</Badge>
                        {user.gemini_access === 'pending' && (
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={busy || loading}
                            onClick={() =>
                              void save(() =>
                                apiClient.put(
                                  `${root}/llm/access/${encodeURIComponent(user.user_id)}`,
                                  { access: 'denied' },
                                  token,
                                ),
                              )
                            }
                          >
                            Deny request
                          </Button>
                        )}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          </Card>
          <Card variant="outline" className="flex flex-col gap-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-lg font-semibold">
                {t('admin.university.manageSources')}
              </h2>
              <Button asChild variant="outline">
                <Link to="/settings/knowledge">
                  {t('settings.sources.label')}
                </Link>
              </Button>
            </div>
            <p className="text-muted-foreground text-sm">
              {t('admin.university.accessHelp')}
            </p>
            <form
              className="flex flex-wrap gap-3"
              onSubmit={(event) => {
                event.preventDefault();
                setSourceQuery(
                  String(new FormData(event.currentTarget).get('q') ?? ''),
                );
                setOffset(0);
              }}
            >
              <div className="min-w-0 flex-1">
                <Input
                  type="search"
                  name="q"
                  label={t('admin.university.searchSources')}
                  maxLength={128}
                />
              </div>
              <Button type="submit" variant="outline" disabled={loading}>
                {t('admin.university.search')}
              </Button>
            </form>
            {!loading && sources.length === 0 && (
              <p className="text-muted-foreground text-sm">
                {t('admin.university.noSources')}
              </p>
            )}
            <ul className="divide-border divide-y">
              {sources.map((source) => (
                <li
                  key={source.id}
                  className="grid items-center gap-2 py-2 sm:grid-cols-2"
                >
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <span className="truncate text-sm">{source.name}</span>
                    <Badge variant={statusTone[source.status]}>
                      {t(`admin.university.state.${source.status}`)}
                    </Badge>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Select
                      value={source.access_level ?? ''}
                      disabled={busy || loading}
                      onValueChange={(value) =>
                        void save(() =>
                          apiClient.put(
                            `${root}/sources/${source.id}/access`,
                            { access_level: value },
                            token,
                          ),
                        )
                      }
                    >
                      <SelectTrigger
                        aria-label={t('admin.university.selectAccess')}
                      >
                        <SelectValue
                          placeholder={t('admin.university.unclassified')}
                        />
                      </SelectTrigger>
                      <SelectContent>
                        {levels.map((item) => (
                          <SelectItem key={item} value={item}>
                            {t(`admin.university.level.${item}`)}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    {source.can_reingest &&
                      source.type === 'local' &&
                      source.status !== 'processing' && (
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={busy || loading}
                          onClick={async () => {
                            setQueuedSource('');
                            if (
                              await save(() =>
                                userService.reingestSource(
                                  { source_id: source.id },
                                  token,
                                ),
                              )
                            ) {
                              setQueuedSource(source.name);
                            }
                          }}
                        >
                          {t('settings.sources.reingest')}
                        </Button>
                      )}
                    {source.type === 'local' && source.status === 'ready' && (
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => setPublication(source)}
                      >
                        {t(
                          source.in_library
                            ? 'universityLibrary.manage'
                            : 'universityLibrary.publish',
                        )}
                      </Button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
            {queuedSource && (
              <p role="status">
                {t('admin.university.reingestQueued', { name: queuedSource })}
              </p>
            )}
            <div className="flex gap-2">
              <Button
                variant="outline"
                disabled={offset === 0 || loading}
                onClick={() => setOffset((value) => value - pageSize)}
              >
                {t('admin.university.previous')}
              </Button>
              <Button
                variant="outline"
                disabled={!hasMoreSources || loading}
                onClick={() => setOffset((value) => value + pageSize)}
              >
                {t('admin.university.next')}
              </Button>
            </div>
          </Card>
        </>
      )}
      <UniversityLLMSettings token={token} />
      <UniversityModelUsage token={token} />
      <UniversityProposalPanel
        token={token}
        review
        onChanged={() => setRevision((value) => value + 1)}
      />
      {publication && (
        <UniversityPublicationDialog
          source={publication}
          token={token}
          onClose={() => setPublication(undefined)}
          onSaved={() => {
            setPublication(undefined);
            setRevision((value) => value + 1);
          }}
        />
      )}
      {edit && (
        <Modal
          open
          onOpenChange={(open) => {
            if (!open && !busy) setEdit(undefined);
          }}
          isPerformingTask={busy}
          title={t(
            edit.action === 'rename'
              ? 'admin.university.renameAccount'
              : edit.action === 'revoke'
                ? 'admin.university.revokeSessions'
                : 'admin.university.resetPassword',
          )}
          description={t(
            edit.action === 'rename'
              ? 'admin.university.renameHelp'
              : edit.action === 'revoke'
                ? 'admin.university.revokeSessionsHelp'
                : 'admin.university.resetHelp',
            {
              username: edit.user.username,
              interpolation: { escapeValue: false },
            },
          )}
        >
          <form className="flex flex-col gap-4" onSubmit={editAccount}>
            {edit.action === 'rename' ? (
              <Input
                name="username"
                label={t('auth.local.username')}
                defaultValue={edit.user.username ?? ''}
                autoComplete="off"
                minLength={3}
                maxLength={64}
                required
              />
            ) : edit.action === 'reset' ? (
              <>
                <Input
                  name="password"
                  type="password"
                  autoComplete="new-password"
                  label={t('auth.local.newPassword')}
                  minLength={12}
                  maxLength={128}
                  required
                />
                <Input
                  name="confirm"
                  type="password"
                  autoComplete="new-password"
                  label={t('auth.local.confirmPassword')}
                  minLength={12}
                  maxLength={128}
                  required
                />
              </>
            ) : null}
            {editError && (
              <p role="alert" className="text-destructive text-sm">
                {editError}
              </p>
            )}
            <Button type="submit" loading={busy}>
              {t(
                edit.action === 'revoke'
                  ? 'admin.university.revokeSessions'
                  : 'admin.university.save',
              )}
            </Button>
          </form>
        </Modal>
      )}
    </div>
  );
}
