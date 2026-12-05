import { type FormEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';

import userService from '../api/services/userService';
import { Button } from './ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from './ui/dialog';
import { Input } from './ui/input';

export default function LocalPasswordDialog({
  open,
  onOpenChange,
  token,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  token: string | null;
}) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setBusy(true);
    setError('');
    const values = new FormData(event.currentTarget);
    try {
      const response = await userService.changeLocalPassword(
        token,
        String(values.get('current') ?? ''),
        String(values.get('new') ?? ''),
      );
      if (response.ok) {
        localStorage.removeItem('authToken');
        window.location.reload();
      } else if (response.status === 429) {
        setError(t('auth.local.rateLimited'));
      } else if (response.status === 401) {
        setError(t('auth.local.passwordRejected'));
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
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogTitle>{t('auth.local.changePassword')}</DialogTitle>
        <DialogDescription>
          {t('auth.local.changePasswordHelp')}
        </DialogDescription>
        <form className="flex flex-col gap-4" onSubmit={submit}>
          <Input
            name="current"
            type="password"
            autoComplete="current-password"
            label={t('auth.local.currentPassword')}
            maxLength={128}
            required
          />
          <Input
            name="new"
            type="password"
            autoComplete="new-password"
            label={t('auth.local.newPassword')}
            minLength={12}
            maxLength={128}
            required
          />
          {error && (
            <p role="alert" className="text-destructive text-sm">
              {error}
            </p>
          )}
          <Button type="submit" disabled={busy}>
            {t('auth.local.changePassword')}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
