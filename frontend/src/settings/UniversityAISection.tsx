import { Brain, Cpu, Info, Sparkles } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSelector } from 'react-redux';

import apiClient from '../api/client';
import { Button } from '../components/ui/button';
import { Card } from '../components/ui/card';
import { SectionHeader } from '../components/ui/section-header';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../components/ui/select';
import { SettingRow, SettingRows } from '../components/ui/setting-row';
import { Switch } from '../components/ui/switch';
import {
  universityModelPath,
  universityModes,
  universityPreferencesChanged,
  type UniversityMode,
  type UniversityModelAvailability,
} from '../conversation/universityModels';
import { selectToken } from '../preferences/preferenceSlice';

export default function UniversityAISection() {
  const token = useSelector(selectToken);
  return token ? <UniversityAISettings key={token} token={token} /> : null;
}

function UniversityAISettings({ token }: { token: string }) {
  const { t } = useTranslation();
  const [data, setData] = useState<UniversityModelAvailability>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const [revision, refresh] = useState(0);

  useEffect(() => {
    const onFocus = () => refresh((value) => value + 1);
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    apiClient
      .get(universityModelPath, token, {}, signal)
      .then(async (response) => {
        if (!response.ok) throw new Error('university_ai');
        const next: UniversityModelAvailability = await response.json();
        if (!signal.aborted) {
          setData(next);
          setError(false);
        }
      })
      .catch(() => {
        if (!signal.aborted) setError(true);
      });
    return () => controller.abort();
  }, [token, revision]);

  async function update(changes?: {
    gemini_opt_in?: boolean;
    default_mode?: UniversityMode | null;
  }) {
    setBusy(true);
    setError(false);
    try {
      const response: Response = changes
        ? await apiClient.patch(universityModelPath, changes, token)
        : await apiClient.post(
            `${universityModelPath}/access/request`,
            {},
            token,
          );
      if (!response.ok) throw new Error('university_ai');
      setData(await response.json());
      window.dispatchEvent(new Event(universityPreferencesChanged));
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }

  const prefs = data?.preferences;
  const requestAccess =
    prefs &&
    (prefs.permission === 'approvalRequired' ||
      prefs.permission === 'accessDenied');
  const reason =
    prefs &&
    data &&
    (prefs.permission === 'allowed' ? data.gemini.status : prefs.permission);
  return (
    <section className="flex flex-col gap-4" aria-busy={busy}>
      <div className="flex items-center gap-3">
        <Brain
          aria-hidden
          className="bg-secondary text-secondary-foreground size-10 shrink-0 rounded-xl p-2.5"
        />
        <SectionHeader
          title={t('brand.settings.ai')}
          description={t('brand.settings.aiDescription')}
        />
      </div>
      {prefs && data ? (
        <>
          <SettingRows>
            <SettingRow
              label={t('universityLLM.account.consent')}
              description={t(`universityLLM.status.${reason}`, {
                provider: 'Gemini',
              })}
              after={
                requestAccess ? (
                  <Button
                    variant="outline"
                    disabled={busy}
                    onClick={() => void update()}
                  >
                    {t('universityLLM.account.request')}
                  </Button>
                ) : undefined
              }
            >
              <Switch
                checked={prefs.permission === 'allowed' && prefs.gemini_opt_in}
                disabled={busy || prefs.permission !== 'allowed'}
                onCheckedChange={(checked) =>
                  void update({ gemini_opt_in: checked })
                }
              />
            </SettingRow>
            <SettingRow
              label={t('universityLLM.account.model')}
              description={
                data.user_selection ? undefined : t('universityLLM.locked')
              }
              stack
            >
              <Select
                value={
                  data.user_selection
                    ? (prefs.default_mode ?? 'system')
                    : data.default_mode
                }
                onValueChange={(value) =>
                  void update({
                    default_mode:
                      value === 'system' ? null : (value as UniversityMode),
                  })
                }
                disabled={busy || !data.user_selection}
              >
                <SelectTrigger
                  size="field"
                  shape="pill"
                  className="w-full sm:min-w-48"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="system">
                    {t('universityLLM.account.inherit')}
                  </SelectItem>
                  {universityModes.map((mode) => (
                    <SelectItem
                      key={mode}
                      value={mode}
                      disabled={
                        mode !== 'auto' && data[mode].status !== 'ready'
                      }
                    >
                      {t(`universityLLM.mode.${mode}`)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </SettingRow>
          </SettingRows>
          <Card variant="subtle" className="flex-row items-start">
            <Info aria-hidden className="text-primary mt-0.5 size-4 shrink-0" />
            <p>{t('brand.settings.cloudPolicy')}</p>
          </Card>
          <Card variant="subtle">
            <SectionHeader
              as="h3"
              size="xs"
              title={t('brand.settings.aiStatus')}
            />
            <SettingRows>
              {(
                [
                  ['qwen', Cpu, 'Qwen'],
                  ['gemini', Sparkles, 'Gemini Cloud'],
                ] as const
              ).map(([provider, Icon, name]) => (
                <SettingRow
                  key={provider}
                  as="h3"
                  label={
                    <span className="flex items-center gap-2">
                      <Icon aria-hidden className="text-primary size-4" />
                      {name}
                    </span>
                  }
                  description={data[provider].model || undefined}
                  stack
                >
                  <span className="text-muted-foreground text-xs">
                    {t(
                      `universityLLM.status.${provider === 'gemini' ? (reason ?? data.gemini.status) : data.qwen.status}`,
                      { provider: name },
                    )}
                  </span>
                </SettingRow>
              ))}
            </SettingRows>
          </Card>
        </>
      ) : !error ? (
        <p role="status">{t('universityLLM.loading')}</p>
      ) : null}
      {error && (
        <div className="flex flex-wrap items-center gap-2">
          <p role="alert">{t('universityLLM.account.error')}</p>
          <Button
            variant="outline"
            onClick={() => refresh((value) => value + 1)}
          >
            {t('universityLLM.account.reload')}
          </Button>
        </div>
      )}
    </section>
  );
}
