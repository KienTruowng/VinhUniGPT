import {
  ArrowRight,
  BookOpen,
  Eye,
  EyeOff,
  MessageCircle,
  Moon,
  Quote,
  ShieldCheck,
  Sun,
} from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';

import userService from '../api/services/userService';
import VinhUniMark from '../assets/vinhuni-mark.svg?react';
import { useDarkTheme } from '../hooks';
import { Alert } from './ui/alert';
import { Button } from './ui/button';
import { Checkbox } from './ui/checkbox';
import { IconButton } from './ui/icon-button';
import { Input } from './ui/input';
import { Label } from './ui/label';

const rememberKey = 'vinhgpt:remembered-username';
const features = [
  { key: 'ask', icon: MessageCircle },
  { key: 'search', icon: BookOpen },
  { key: 'cite', icon: Quote },
  { key: 'access', icon: ShieldCheck },
] as const;

export default function LocalSignIn({
  onSignIn,
}: {
  onSignIn: (token: string) => void;
}) {
  const { t } = useTranslation();
  const [dark, toggleTheme] = useDarkTheme();
  const [remembered] = useState(() => localStorage.getItem(rememberKey) ?? '');
  const [remember, setRemember] = useState(Boolean(remembered));
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const signIn = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setBusy(true);
    setError('');
    const form = new FormData(event.currentTarget);
    const username = String(form.get('username') ?? '').trim();
    try {
      const response = await userService.localSignIn(
        username,
        String(form.get('password') ?? ''),
      );
      if (response.status === 429) {
        setError(t('auth.local.rateLimited'));
      } else if (response.status === 401) {
        setError(t('auth.local.invalidCredentials'));
      } else if (response.ok) {
        const result = await response.json();
        if (typeof result.token !== 'string') throw new Error('missing_token');
        if (remember) localStorage.setItem(rememberKey, username);
        else localStorage.removeItem(rememberKey);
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
    <main className="bg-background h-dvh overflow-y-auto">
      <div className="grid min-h-full md:grid-cols-2">
        <section className="local-auth-brand text-primary-foreground flex flex-col justify-center px-6 py-8 sm:px-10 md:px-12 md:py-12 xl:px-20">
          <div className="mx-auto w-full max-w-xl">
            <div className="flex items-center gap-4">
              <VinhUniMark
                className="text-primary size-12 shrink-0 md:size-16"
                aria-hidden
              />
              <div>
                <p className="text-2xl font-bold md:text-3xl">
                  {t('brand.name')}
                </p>
                <p className="text-sm">{t('brand.university')}</p>
              </div>
            </div>
            <h2 className="mt-6 text-xl leading-tight font-semibold md:mt-16 md:text-4xl xl:text-5xl">
              {t('auth.local.brandHeading')}
            </h2>
            <p className="mt-3 max-w-prose text-sm leading-relaxed opacity-90 md:text-base">
              {t('brand.home.description')}
            </p>
            <ul className="mt-8 hidden grid-cols-1 gap-3 md:grid xl:grid-cols-2">
              {features.map(({ key, icon: Icon }) => (
                <li
                  className="border-primary-foreground/25 flex items-center gap-3 rounded-lg border p-3 text-sm"
                  key={key}
                >
                  <Icon className="size-5 shrink-0" aria-hidden />
                  {t(`auth.local.features.${key}`)}
                </li>
              ))}
            </ul>
          </div>
        </section>
        <section className="relative flex items-center justify-center px-6 py-14 sm:px-12 md:px-14">
          <IconButton
            aria-pressed={dark}
            className="absolute top-3 right-4 sm:top-5 sm:right-6"
            icon={dark ? Sun : Moon}
            label={t('auth.local.toggleTheme')}
            onClick={toggleTheme}
            variant="ghost-muted"
          />
          <div className="w-full max-w-sm">
            <h1 className="text-foreground text-3xl leading-tight font-semibold md:text-4xl">
              {t('auth.local.welcome')}
            </h1>
            <p className="text-muted-foreground mt-3 text-sm leading-relaxed">
              {t('auth.signInToContinue')}
            </p>
            <form
              aria-busy={busy}
              className="mt-8 flex flex-col gap-5"
              onSubmit={signIn}
            >
              <Input
                autoCapitalize="none"
                autoComplete="username"
                defaultValue={remembered}
                disabled={busy}
                label={t('auth.local.username')}
                labelSurface="background"
                maxLength={64}
                name="username"
                spellCheck={false}
                required
              />
              <div className="flex items-center gap-2">
                <div className="min-w-0 flex-1">
                  <Input
                    autoComplete="current-password"
                    disabled={busy}
                    label={t('auth.local.password')}
                    labelSurface="background"
                    maxLength={128}
                    name="password"
                    type={showPassword ? 'text' : 'password'}
                    required
                  />
                </div>
                <IconButton
                  icon={showPassword ? EyeOff : Eye}
                  label={t(
                    showPassword
                      ? 'auth.local.hidePassword'
                      : 'auth.local.showPassword',
                  )}
                  onClick={() => setShowPassword((shown) => !shown)}
                  variant="outline"
                />
              </div>
              <div className="flex items-center gap-2">
                <Checkbox
                  checked={remember}
                  disabled={busy}
                  id="local-remember-username"
                  onCheckedChange={(value) => {
                    setRemember(value === true);
                    if (value !== true) localStorage.removeItem(rememberKey);
                  }}
                />
                <Label htmlFor="local-remember-username">
                  {t('auth.local.rememberUsername')}
                </Label>
              </div>
              {error && (
                <Alert variant="destructive">
                  <p>{error}</p>
                </Alert>
              )}
              <Button
                aria-label={t(
                  busy ? 'auth.local.signingIn' : 'auth.local.signIn',
                )}
                loading={busy}
                size="lg"
                type="submit"
              >
                {t('auth.local.signIn')}
                <ArrowRight aria-hidden />
              </Button>
            </form>
            <p className="text-muted-foreground border-border mt-7 border-t pt-5 text-sm leading-relaxed">
              {t('auth.local.forgotPasswordHelp')}
            </p>
          </div>
        </section>
      </div>
    </main>
  );
}
