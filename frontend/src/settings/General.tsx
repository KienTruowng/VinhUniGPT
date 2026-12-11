import { Moon, Sun } from 'lucide-react';
import React from 'react';
import { useTranslation } from 'react-i18next';
import { useDispatch, useSelector } from 'react-redux';

import userService from '../api/services/userService';
import { Button } from '../components/ui/button';
import { Card } from '../components/ui/card';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../components/ui/select';
import { SectionHeader } from '../components/ui/section-header';
import { SettingRow, SettingRows } from '../components/ui/setting-row';
import { Switch } from '../components/ui/switch';
import PageToolbar from '../components/PageToolbar';
import { useDarkTheme } from '../hooks';
import { cn, focusRing } from '../lib/utils';
import { setUiLanguage } from '../locale/uiLanguage';
import {
  selectToken,
  selectUniversityRole,
  setModalStateDeleteConv,
} from '../preferences/preferenceSlice';
import { selectCurrentWorkspace } from '../workspace/workspaceSlice';
import TaskModelSection from './TaskModelSection';
import { AboutProduct } from './ProductInformation';

export default function General() {
  const { t } = useTranslation();
  return (
    <div>
      <PageToolbar intro={t('settings.general.subtitle')} divider />
      <div className="flex max-w-3xl flex-col gap-10">
        <AppearanceSettings />
        <TaskModelSection />
        <AboutProduct />
        <ConversationDataSettings />
      </div>
    </div>
  );
}

export function AppearanceSettings({
  show = 'both',
}: {
  show?: 'both' | 'theme' | 'language';
}) {
  const { t, i18n } = useTranslation();
  const token = useSelector(selectToken);
  const universityRole = useSelector(selectUniversityRole);
  const saving = React.useRef(false);
  const [savingLanguage, setSavingLanguage] = React.useState(false);
  const [languageError, setLanguageError] = React.useState(false);
  const languageOptions = [
    { label: 'Tiếng Việt', value: 'vi' },
    { label: 'English', value: 'en' },
    { label: 'Deutsch', value: 'de' },
    { label: 'Español', value: 'es' },
    { label: 'Français', value: 'fr' },
    { label: '日本語', value: 'ja' },
    { label: '普通话', value: 'zh' },
    { label: '繁體中文（臺灣）', value: 'zh-TW' },
    { label: 'Русский', value: 'ru' },
  ];
  const [, , , selectedTheme, chooseTheme, manual] = useDarkTheme();
  const followingSystem = selectedTheme === 'System';
  const manualDark = manual === 'Dark';
  const themeId = React.useId();
  const languageId = React.useId();

  async function changeLanguage(value: string) {
    if (saving.current) return;
    setLanguageError(false);
    if (!token || !universityRole) {
      await setUiLanguage(i18n, value);
      return;
    }
    saving.current = true;
    setSavingLanguage(true);
    try {
      const response = await userService.updatePreferences(
        { ui_language: value },
        token,
      );
      if (!response.ok) {
        setLanguageError(true);
        return;
      }
      await setUiLanguage(i18n, value);
    } catch {
      setLanguageError(true);
    } finally {
      saving.current = false;
      setSavingLanguage(false);
    }
  }
  return (
    <section className="flex flex-col gap-4">
      <SectionHeader
        title={t(
          show === 'language'
            ? 'settings.general.language'
            : 'settings.general.sections.appearance',
        )}
      />
      <SettingRows>
        {show !== 'language' && (
          <>
            <SettingRow label={t('settings.general.theme')} htmlFor={themeId}>
              <button
                id={themeId}
                type="button"
                role="switch"
                aria-label={t('settings.general.dark')}
                aria-checked={manualDark}
                disabled={followingSystem}
                onClick={() => chooseTheme(manualDark ? 'Light' : 'Dark')}
                className={cn(
                  focusRing,
                  'border-border bg-muted text-muted-foreground relative inline-flex h-9 w-20 cursor-pointer items-center justify-around rounded-full border outline-none disabled:cursor-not-allowed disabled:opacity-60',
                )}
              >
                <span
                  aria-hidden
                  className={cn(
                    'bg-primary absolute inset-y-0.5 left-0.5 w-9 rounded-full transition-transform duration-200 ease-out motion-reduce:transition-none',
                    manualDark && 'translate-x-9',
                  )}
                />
                <Sun
                  aria-hidden
                  className={cn(
                    'relative size-4',
                    !manualDark && 'text-primary-foreground',
                  )}
                />
                <Moon
                  aria-hidden
                  className={cn(
                    'relative size-4',
                    manualDark && 'text-primary-foreground',
                  )}
                />
              </button>
            </SettingRow>
            <SettingRow label={t('settings.general.system')}>
              <Switch
                checked={followingSystem}
                onCheckedChange={(enabled) =>
                  chooseTheme(enabled ? 'System' : manual)
                }
              />
            </SettingRow>
          </>
        )}
        {show !== 'theme' && (
          <SettingRow
            label={t('settings.general.language')}
            description={t('settings.general.languageDescription')}
            htmlFor={languageId}
            stack
            after={
              languageError ? (
                <p className="text-destructive text-sm" role="alert">
                  {t('settings.general.languageSaveFailed')}
                </p>
              ) : undefined
            }
          >
            <Select
              value={i18n.resolvedLanguage ?? i18n.language}
              disabled={savingLanguage}
              onValueChange={(value) => void changeLanguage(value)}
            >
              <SelectTrigger
                id={languageId}
                className="w-full sm:w-56"
                size="field"
                shape="pill"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {languageOptions.map((opt) => (
                  <SelectItem key={opt.value} value={opt.value}>
                    {opt.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </SettingRow>
        )}
      </SettingRows>
    </section>
  );
}

export function ConversationDataSettings() {
  const { t } = useTranslation();
  const dispatch = useDispatch();
  const workspace = useSelector(selectCurrentWorkspace);
  const workspaceName =
    workspace.kind === 'team'
      ? workspace.name || t('workspace.chat.thisTeam')
      : t('workspace.switcher.personal');
  return (
    <Card
      tone="destructive"
      padding="lg"
      className="flex-row flex-wrap items-center justify-between"
    >
      <SectionHeader
        tone="destructive"
        title={t('settings.general.sections.dangerZone')}
        description={t('settings.general.deleteAllInWorkspace', {
          name: workspaceName,
          interpolation: { escapeValue: false },
        })}
        className="min-w-0 flex-1"
      />
      <Button
        type="button"
        variant="destructive-outline"
        size="field"
        shape="pill"
        className="shrink-0"
        onClick={() => dispatch(setModalStateDeleteConv('ACTIVE'))}
      >
        {t('settings.general.deleteAllLabel')}
      </Button>
    </Card>
  );
}
