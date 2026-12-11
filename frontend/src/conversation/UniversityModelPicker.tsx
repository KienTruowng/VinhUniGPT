import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useDispatch, useSelector, useStore } from 'react-redux';

import apiClient from '../api/client';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../components/ui/select';
import { selectToken } from '../preferences/preferenceSlice';
import type { RootState } from '../store';
import { readerIdFromToken } from '../utils/personLabel';
import { setUniversityMode } from './conversationSlice';
import {
  allowedUniversityMode,
  universityModes,
  universityModelPath,
  universityPreferencesChanged,
  type UniversityMode,
  type UniversityModelAvailability,
} from './universityModels';

function readTabSelection(key?: string): string | undefined {
  try {
    return key ? (sessionStorage.getItem(key) ?? undefined) : undefined;
  } catch {
    return undefined;
  }
}

function storeTabSelection(key?: string, value?: UniversityMode) {
  if (!key) return;
  try {
    if (value) sessionStorage.setItem(key, value);
    else sessionStorage.removeItem(key);
  } catch {
    // The selector still works for this page when browser storage is blocked.
  }
}

export default function UniversityModelPicker() {
  const { t } = useTranslation();
  const dispatch = useDispatch();
  const store = useStore<RootState>();
  const token = useSelector(selectToken);
  const reader = readerIdFromToken(token);
  const storageKey = reader ? `vinhunigpt:chat-model:${reader}` : undefined;
  const selected = useSelector(
    (state: RootState) => state.conversation.universityMode,
  );
  const [status, setStatus] = useState<UniversityModelAvailability>();
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!token) return;
    let controller = new AbortController();
    setStatus(undefined);
    setFailed(false);
    dispatch(setUniversityMode(undefined));
    const reload = () => {
      controller.abort();
      controller = new AbortController();
      const signal = controller.signal;
      apiClient
        .get(universityModelPath, token, {}, signal)
        .then(async (response) => {
          if (!response.ok) throw new Error('university_models_unavailable');
          const data: UniversityModelAvailability = await response.json();
          if (!signal.aborted) {
            setStatus(data);
            setFailed(false);
            const current =
              store.getState().conversation.universityMode ??
              readTabSelection(storageKey);
            const mode = allowedUniversityMode(current, data);
            if (current && !mode) storeTabSelection(storageKey);
            dispatch(setUniversityMode(mode));
          }
        })
        .catch(() => {
          if (!signal.aborted) setFailed(true);
        });
    };
    reload();
    window.addEventListener('focus', reload);
    window.addEventListener(universityPreferencesChanged, reload);
    return () => {
      controller.abort();
      window.removeEventListener('focus', reload);
      window.removeEventListener(universityPreferencesChanged, reload);
    };
  }, [dispatch, storageKey, store, token]);

  const help = failed
    ? t('universityLLM.unavailable')
    : !status
      ? t('universityLLM.loading')
      : !status.user_selection
        ? t('universityLLM.locked')
        : status.gemini.status !== 'ready'
          ? t(`universityLLM.status.${status.gemini.status}`, {
              provider: 'Gemini',
            })
          : undefined;

  return (
    <Select
      value={selected ?? status?.default_mode ?? 'auto'}
      onValueChange={(value) => {
        if (!status) return;
        const mode = allowedUniversityMode(value, status);
        if (!mode) return;
        storeTabSelection(storageKey, mode);
        dispatch(setUniversityMode(mode));
      }}
      disabled={!status?.user_selection}
    >
      <SelectTrigger
        aria-label={t('universityLLM.label')}
        title={help}
        size="sm"
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {universityModes.map((mode) => {
          const provider = mode === 'auto' ? undefined : status?.[mode];
          return (
            <SelectItem
              key={mode}
              value={mode}
              disabled={mode !== 'auto' && provider?.status !== 'ready'}
            >
              {provider && provider.status !== 'ready'
                ? t(`universityLLM.status.${provider.status}`, {
                    provider: t(`universityLLM.mode.${mode}`),
                  })
                : t(`universityLLM.mode.${mode}`)}
            </SelectItem>
          );
        })}
      </SelectContent>
    </Select>
  );
}
