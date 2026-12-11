import { type FormEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';

import userService from '../api/services/userService';
import { forgetPushSubscription } from '../backgroundJobs/webPush';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Modal } from './ui/modal';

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
      const replacement = String(values.get('new') ?? '');
      if (replacement !== values.get('confirm')) {
        setError(t('auth.local.passwordMismatch'));
        return;
      }
      const response = await userService.changeLocalPassword(
        token,
        String(values.get('current') ?? ''),
        replacement,
      );
      if (response.ok) {
        await forgetPushSubscription(token);
        if (localStorage.getItem('authToken') === token) {
          localStorage.removeItem('authToken');
        }
        window.location.replace('/');
      } else if (response.status === 429) {
        setError(t('auth.local.rateLimited'));
      } else {
        const result = await response.json();
        setError(
          t(
            result.error === 'invalid_credentials' || response.status === 401
              ? 'auth.local.passwordRejected'
              : result.error === 'invalid_password'
                ? 'auth.local.passwordLength'
                : 'auth.local.unavailable',
          ),
        );
      }
    } catch {
      setError(t('auth.local.unavailable'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onOpenChange={(open) => {
        if (!busy) onOpenChange(open);
      }}
      isPerformingTask={busy}
      title={t('auth.local.changePassword')}
      description={t('auth.local.changePasswordHelp')}
      size="sm"
    >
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
        <Input
          name="confirm"
          type="password"
          autoComplete="new-password"
          label={t('auth.local.confirmPassword')}
          minLength={12}
          maxLength={128}
          required
        />
        {error && (
          <p role="alert" className="text-destructive text-sm">
            {error}
          </p>
        )}
        <Button type="submit" loading={busy}>
          {t('auth.local.changePassword')}
        </Button>
      </form>
    </Modal>
  );
}
