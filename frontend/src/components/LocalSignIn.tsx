import { type FormEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';

import userService from '../api/services/userService';
import VinhUniMark from '../assets/vinhuni-mark.svg?react';
import { Button } from './ui/button';
import { Card } from './ui/card';
import { Input } from './ui/input';

export default function LocalSignIn({
  onSignIn,
}: {
  onSignIn: (token: string) => void;
}) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const signIn = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setBusy(true);
    setError('');
    const form = new FormData(event.currentTarget);
    try {
      const response = await userService.localSignIn(
        String(form.get('username') ?? ''),
        String(form.get('password') ?? ''),
      );
      if (response.status === 429) {
        setError(t('auth.local.rateLimited'));
      } else if (response.status === 401) {
        setError(t('auth.local.invalidCredentials'));
      } else if (response.ok) {
        const result = await response.json();
        if (typeof result.token !== 'string') throw new Error('missing_token');
        onSignIn(result.token);
      } else {
        setError(t('auth.local.unavailable'));
      }
    } catch {
      setError(t('auth.local.unavailable'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="auth-brand-surface flex h-dvh items-center justify-center overflow-auto p-4">
      <Card variant="outline" padding="lg" className="w-full max-w-md">
        <div className="flex flex-col items-center gap-3 pb-5 text-center">
          <VinhUniMark className="text-primary size-14" aria-hidden />
          <div>
            <h1 className="text-foreground text-3xl font-bold">
              {t('brand.name')}
            </h1>
            <p className="text-muted-foreground mt-2 text-sm">
              {t('brand.slogan')}
            </p>
          </div>
        </div>
        <form className="flex flex-col gap-4" onSubmit={signIn}>
          <Input
            name="username"
            label={t('auth.local.username')}
            autoComplete="username"
            maxLength={64}
            required
          />
          <Input
            name="password"
            label={t('auth.local.password')}
            type="password"
            autoComplete="current-password"
            maxLength={128}
            required
          />
          {error && (
            <p role="alert" className="text-destructive text-sm">
              {error}
            </p>
          )}
          <Button type="submit" shape="pill" disabled={busy}>
            {t('auth.local.signIn')}
          </Button>
        </form>
      </Card>
    </main>
  );
}
