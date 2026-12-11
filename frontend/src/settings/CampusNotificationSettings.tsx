import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useDispatch, useSelector, useStore } from 'react-redux';

import userService from '../api/services/userService';
import { SectionHeader } from '../components/ui/section-header';
import { SettingRow, SettingRows } from '../components/ui/setting-row';
import { Switch } from '../components/ui/switch';
import {
  selectInAppNotifications,
  setInAppNotifications,
} from '../notifications/notificationsSlice';
import { selectToken } from '../preferences/preferenceSlice';
import type { RootState } from '../store';

export default function CampusNotificationSettings() {
  const { t } = useTranslation();
  const dispatch = useDispatch();
  const store = useStore<RootState>();
  const token = useSelector(selectToken);
  const enabled = useSelector(selectInAppNotifications);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const write = useRef(false);
  const [error, setError] = useState(false);
  const [reload, setReload] = useState(0);
  const label = t('brand.settings.notificationsInApp');

  useEffect(() => {
    let active = true;
    async function readPreference() {
      if (!token) return;
      try {
        const response = await userService.getPreferences(token);
        if (!response.ok) throw new Error('Preferences lookup failed');
        const preference = (await response.json()).in_app_notifications;
        if (typeof preference !== 'boolean')
          throw new Error('Notification preference unavailable');
        if (active) {
          dispatch(setInAppNotifications(preference));
          setLoading(false);
        }
      } catch {
        if (active) setError(true);
      }
    }
    void readPreference();
    return () => {
      active = false;
    };
  }, [dispatch, reload, token]);

  async function save(checked: boolean) {
    if (!token || write.current) return;
    write.current = true;
    setSaving(true);
    setError(false);
    try {
      const response = await userService.updatePreferences(
        { in_app_notifications: checked },
        token,
      );
      if (!response.ok) throw new Error('Preference write failed');
      if (selectToken(store.getState()) === token)
        dispatch(setInAppNotifications(checked));
    } catch {
      setError(true);
    } finally {
      write.current = false;
      setSaving(false);
    }
  }

  return (
    <section className="flex flex-col gap-4">
      <SectionHeader title={t('brand.settings.notifications')} />
      <SettingRows>
        <SettingRow
          label={label}
          description={t('brand.settings.notificationsDescription')}
          after={
            error ? (
              <div
                className="text-destructive flex flex-wrap gap-2 text-sm"
                role="alert"
              >
                {t('brand.settings.notificationsError')}
                {loading ? (
                  <button
                    className="text-primary underline"
                    type="button"
                    onClick={() => {
                      setError(false);
                      setReload((value) => value + 1);
                    }}
                  >
                    {t('retry')}
                  </button>
                ) : null}
              </div>
            ) : undefined
          }
        >
          <Switch
            aria-label={label}
            checked={enabled}
            disabled={loading || saving}
            onCheckedChange={(value) => void save(value)}
          />
        </SettingRow>
      </SettingRows>
    </section>
  );
}
