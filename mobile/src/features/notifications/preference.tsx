import { useRef, useState } from 'react';
import { Switch } from 'react-native';
import { useInterfaceText, useSession } from '../../auth/session';
import { State } from '../../ui/primitives';
import { SettingsRow } from '../../ui/settings';
import { useTheme } from '../../ui/theme';

export function NotificationPreference() {
  const { profile, changePresentationPreference } = useSession();
  const { colors } = useTheme();
  const t = useInterfaceText();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(false);
  const lock = useRef(false);
  const label = t('Thông báo trong ứng dụng', 'In-app notifications');
  if (profile?.in_app_notifications === undefined) return null;

  async function save(value: boolean) {
    if (lock.current) return;
    lock.current = true;
    setSaving(true);
    setError(false);
    try {
      await changePresentationPreference({ in_app_notifications: value });
    } catch {
      setError(true);
    } finally {
      lock.current = false;
      setSaving(false);
    }
  }

  return <>
    <SettingsRow icon="bell" title={label}>
      <Switch accessibilityLabel={label} value={profile.in_app_notifications} disabled={saving}
        trackColor={{ true: colors.accent, false: colors.border }}
        onValueChange={value => void save(value)} />
    </SettingsRow>
    <State error={error ? t('Không thể lưu tùy chọn thông báo.', 'Could not save the notification setting.') : undefined} />
  </>;
}
