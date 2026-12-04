import React from 'react';
import { useTranslation } from 'react-i18next';
import { useDispatch, useSelector } from 'react-redux';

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
import PageToolbar from '../components/PageToolbar';
import { useDarkTheme } from '../hooks';
import { setModalStateDeleteConv } from '../preferences/preferenceSlice';
import { selectCurrentWorkspace } from '../workspace/workspaceSlice';
import TaskModelSection from './TaskModelSection';

export default function General() {
  const { t, i18n } = useTranslation();
  const themes = [
    { value: 'Light', label: t('settings.general.light') },
    { value: 'Dark', label: t('settings.general.dark') },
  ];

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
  const [isDarkTheme, toggleTheme] = useDarkTheme();
  const selectedTheme = isDarkTheme ? 'Dark' : 'Light';
  const dispatch = useDispatch();
  // Delete all clears the chats of the workspace the app is in.
  const workspace = useSelector(selectCurrentWorkspace);
  const workspaceName =
    workspace.kind === 'team'
      ? workspace.name || t('workspace.chat.thisTeam')
      : t('workspace.switcher.personal');
  const themeId = React.useId();
  const languageId = React.useId();
  return (
    <div>
      <PageToolbar intro={t('settings.general.subtitle')} divider />
      <div className="flex max-w-3xl flex-col gap-10">
        <section className="flex flex-col gap-4">
          <SectionHeader title={t('settings.general.sections.appearance')} />
          <SettingRows>
            <SettingRow
              label={t('settings.general.theme')}
              description={t('settings.general.themeDescription')}
              htmlFor={themeId}
              stack
            >
              <Select
                value={selectedTheme}
                onValueChange={(value) => {
                  if (value !== selectedTheme) toggleTheme();
                }}
              >
                <SelectTrigger
                  id={themeId}
                  className="w-full sm:w-56"
                  size="field"
                  shape="pill"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {themes.map((theme) => (
                    <SelectItem key={theme.value} value={theme.value}>
                      {theme.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </SettingRow>
            <SettingRow
              label={t('settings.general.language')}
              description={t('settings.general.languageDescription')}
              htmlFor={languageId}
              stack
            >
              <Select
                value={i18n.resolvedLanguage ?? i18n.language}
                onValueChange={(value) => void i18n.changeLanguage(value)}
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
          </SettingRows>
        </section>
        <TaskModelSection />
        <Card variant="subtle" padding="lg">
          <SectionHeader
            title={t('brand.attribution.title')}
            description={t('brand.attribution.description')}
          />
          <div className="flex flex-wrap gap-x-5 gap-y-2">
            <Button asChild variant="link" size="text">
              <a
                href="https://github.com/arc53/DocsGPT"
                target="_blank"
                rel="noreferrer"
              >
                {t('brand.attribution.source')}
              </a>
            </Button>
            <Button asChild variant="link" size="text">
              <a href="/licenses/docsgpt.txt" target="_blank" rel="noreferrer">
                {t('brand.attribution.license')}
              </a>
            </Button>
          </div>
        </Card>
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
      </div>
    </div>
  );
}
