import { type FormEvent, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import StatCard from '../components/StatCard';
import { Button } from '../components/ui/button';
import { Card } from '../components/ui/card';
import { Input } from '../components/ui/input';
import { LoadingState } from '../components/ui/loading-state';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../components/ui/select';
import apiClient from '../api/client';

const root = '/api/vinhgpt/admin';
const roles = ['student', 'staff', 'admin'] as const;
const levels = ['public', 'staff_only', 'admin_only'] as const;
const states = ['ready', 'processing', 'failed'] as const;
const pageSize = 25;

type Role = (typeof roles)[number];
type Level = (typeof levels)[number];
type User = {
  user_id: string;
  username: string | null;
  email: string | null;
  role: Role;
  active: boolean;
};
type Source = { id: string; name: string; access_level: Level | null };
type UniversityData = {
  accounts: number;
  questions: number;
  roles: Partial<Record<Role, number>>;
  documents: Partial<Record<(typeof states)[number], number>>;
};

export default function UniversityOverview({ token }: { token: string }) {
  const { t, i18n } = useTranslation();
  const [data, setData] = useState<UniversityData>();
  const [users, setUsers] = useState<User[]>([]);
  const [sources, setSources] = useState<Source[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  const [offset, setOffset] = useState(0);
  const [role, setRole] = useState<Role>('student');
  const number = new Intl.NumberFormat(i18n.resolvedLanguage);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError('');
    Promise.all(
      ['overview', 'users', `sources?offset=${offset}&limit=${pageSize}`].map(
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
        setData(overview);
        setUsers(accounts.users);
        setSources(documents.sources);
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
  }, [offset, revision, t, token]);

  const save = async (send: () => Promise<Response>) => {
    setBusy(true);
    setError('');
    try {
      const response = await send();
      if (!response.ok) {
        setError(t('admin.university.saveFailed'));
        return false;
      }
      setRevision((value) => value + 1);
      return true;
    } catch {
      setError(t('admin.university.saveFailed'));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const create = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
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
    if (success) form.reset();
  };

  if (loading) return <LoadingState fill="block" />;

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
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <StatCard
              label={t('admin.university.accounts')}
              value={number.format(data.accounts)}
            />
            <StatCard
              label={t('admin.university.questions')}
              value={number.format(data.questions)}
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
            <ul className="divide-border divide-y">
              {users.map((user) => {
                const url = `${root}/users/${encodeURIComponent(user.user_id)}`;
                return (
                  <li
                    key={user.user_id}
                    className="grid items-center gap-2 py-2 sm:grid-cols-3"
                  >
                    <span className="truncate text-sm">
                      {user.username || user.email || user.user_id}
                    </span>
                    <Select
                      value={user.role}
                      disabled={busy || !user.active}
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
                      <Button
                        variant="outline"
                        disabled={busy}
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
                    )}
                  </li>
                );
              })}
            </ul>
          </Card>
          <Card variant="outline" className="flex flex-col gap-4">
            <h2 className="text-lg font-semibold">
              {t('admin.university.manageSources')}
            </h2>
            <p className="text-muted-foreground text-sm">
              {t('admin.university.accessHelp')}
            </p>
            <ul className="divide-border divide-y">
              {sources.map((source) => (
                <li
                  key={source.id}
                  className="grid items-center gap-2 py-2 sm:grid-cols-2"
                >
                  <span className="truncate text-sm">{source.name}</span>
                  <Select
                    value={source.access_level ?? ''}
                    disabled={busy}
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
                </li>
              ))}
            </ul>
            <div className="flex gap-2">
              <Button
                variant="outline"
                disabled={offset === 0}
                onClick={() => setOffset((value) => value - pageSize)}
              >
                {t('admin.university.previous')}
              </Button>
              <Button
                variant="outline"
                disabled={sources.length < pageSize}
                onClick={() => setOffset((value) => value + pageSize)}
              >
                {t('admin.university.next')}
              </Button>
            </div>
          </Card>
        </>
      )}
    </div>
  );
}
