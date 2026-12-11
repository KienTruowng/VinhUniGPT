import { BookOpen, FileText, GraduationCap } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useDispatch, useSelector } from 'react-redux';
import { Link } from 'react-router-dom';

import modelService from './api/services/modelService';
import VinhUniMark from './assets/vinhuni-mark.svg?react';
import { Button } from './components/ui/button';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from './components/ui/select';
import { selectFolderWorkspaceId } from './components/folders/folderWorkspace';
import HeroSuggestions from './hero/HeroSuggestions';
import { groupModels } from './models/modelGroups';
import {
  selectAvailableModels,
  selectSelectedModel,
  selectToken,
  selectUniversityRole,
  setAvailableModels,
  setSelectedModel,
} from './preferences/preferenceSlice';
import {
  captureWorkspace,
  PERSONAL_WORKSPACE,
} from './workspace/requestWorkspace';

import type { Model } from './models/types';

/**
 * The model picker of the empty chat. The list is the workspace's (a team
 * offers no one's own custom models): it loads again after a sign-in or a
 * switch, and an answer from before a switch is dropped.
 */
export function HeroModelSelect() {
  const { t } = useTranslation();
  const dispatch = useDispatch();
  const selectedModel = useSelector(selectSelectedModel);
  const availableModels = useSelector(selectAvailableModels);
  const token = useSelector(selectToken);
  const workspaceId = useSelector(selectFolderWorkspaceId);
  const universityRole = useSelector(selectUniversityRole);
  // Tracks which token and workspace the cached availableModels were loaded
  // for. Without this, the early-return below pins the anonymous/built-in
  // list forever once it's populated — login/logout never refetches
  // and a user's BYOM models stay invisible; a switch would keep the old
  // workspace's list.
  const [loadedFor, setLoadedFor] = useState<{
    token: string | null;
    workspace: string;
  } | null>(null);
  const listIsCurrent =
    loadedFor?.token === token && loadedFor?.workspace === workspaceId;

  useEffect(() => {
    const loadModels = async () => {
      if ((availableModels?.length ?? 0) > 0 && listIsCurrent) {
        return;
      }
      const workspace = captureWorkspace();
      try {
        const response = await modelService.getModels(token);
        if (!response.ok) {
          throw new Error(`API error: ${response.status}`);
        }
        const data = await response.json();
        // Switched meanwhile: the list is the old workspace's.
        if (!workspace.isCurrent()) return;
        const models = data.models || [];
        const transformed = modelService.transformModels(models);

        dispatch(setAvailableModels(transformed));
        setLoadedFor({ token, workspace: workspace.id });
        if (!selectedModel && transformed.length > 0) {
          const defaultModel =
            transformed.find((m: Model) => m.id === data.default_model_id) ||
            transformed[0];
          dispatch(setSelectedModel(defaultModel));
        } else if (selectedModel && transformed.length > 0) {
          const isValid = transformed.find(
            (m: Model) => m.id === selectedModel.id,
          );
          if (!isValid) {
            const defaultModel =
              transformed.find((m: Model) => m.id === data.default_model_id) ||
              transformed[0];
            dispatch(setSelectedModel(defaultModel));
          }
        }
      } catch (error) {
        console.error('Failed to load models:', error);
      }
    };

    loadModels();
  }, [
    availableModels?.length,
    dispatch,
    listIsCurrent,
    selectedModel,
    token,
    workspaceId,
  ]);

  if (universityRole && workspaceId === PERSONAL_WORKSPACE) return null;

  const hasModels = availableModels && (availableModels?.length ?? 0) > 0;
  const groups = groupModels(availableModels ?? []);
  const builtinModels = groups.builtin;
  // Until the list is this workspace's, custom models (a person's own or a
  // team's) wait: the old list may hold Personal's in a team, or another
  // team's.
  const userModels = listIsCurrent ? groups.user : [];
  const teamModels = listIsCurrent ? groups.team : [];
  const modelItems = (models: Model[]) =>
    models.map((model) => (
      <SelectItem key={model.id} value={model.id}>
        {model.display_name}
      </SelectItem>
    ));

  return (
    <Select
      value={selectedModel?.id}
      onValueChange={(value) => {
        const model = availableModels?.find((m: Model) => m.id === value);
        if (model) dispatch(setSelectedModel(model));
      }}
      disabled={!hasModels}
    >
      <SelectTrigger
        shape="pill"
        className="w-full"
        /* Model names are product names, and a page translator rewrapping
           this text as the model list loads breaks React's next commit. */
        translate="no"
      >
        <SelectValue placeholder={t('conversation.selectModel')} />
      </SelectTrigger>
      <SelectContent capped translate="no">
        {!hasModels ? (
          <div className="text-muted-foreground px-2 py-1.5 text-sm">
            {t('agents.form.modelsPopup.noOptionsMessage')}
          </div>
        ) : userModels.length === 0 && teamModels.length === 0 ? (
          modelItems(builtinModels)
        ) : (
          // Headings only once there are custom models to tell apart.
          <>
            {builtinModels.length > 0 && (
              <SelectGroup>
                <SelectLabel>
                  {t('settings.customModels.modelsGroup.builtin')}
                </SelectLabel>
                {modelItems(builtinModels)}
              </SelectGroup>
            )}
            {teamModels.length > 0 && (
              <SelectGroup>
                <SelectLabel>
                  {t('settings.customModels.team.pickerGroup')}
                </SelectLabel>
                {modelItems(teamModels)}
              </SelectGroup>
            )}
            {userModels.length > 0 && (
              <SelectGroup>
                <SelectLabel>
                  {t('settings.customModels.modelsGroup.user')}
                </SelectLabel>
                {modelItems(userModels)}
              </SelectGroup>
            )}
          </>
        )}
      </SelectContent>
    </Select>
  );
}

export default function Hero({
  handleQuestion,
}: {
  handleQuestion: ({
    question,
    isRetry,
  }: {
    question: string;
    isRetry?: boolean;
  }) => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="text-foreground flex min-h-full w-full flex-col items-center px-2 sm:px-4">
      <div className="flex w-full grow flex-col items-center justify-center gap-5 py-6 text-center sm:gap-6">
        <div className="flex max-w-2xl flex-col items-center gap-2">
          <VinhUniMark
            aria-hidden
            className="text-primary mb-1 size-10 sm:size-12"
          />
          <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">
            {t('brand.name')}
          </h1>
          <p className="text-muted-foreground max-w-md text-sm leading-relaxed sm:text-base">
            {t('brand.home.description')}
          </p>
        </div>
        <div className="w-full max-w-64">
          <HeroModelSelect />
        </div>
        <div className="flex w-full flex-wrap justify-center gap-2">
          <Button
            type="button"
            variant="ghost"
            onClick={() =>
              handleQuestion({ question: t('brand.home.trainingQuestion') })
            }
          >
            <GraduationCap aria-hidden />
            {t('brand.home.training')}
          </Button>
          <Button
            type="button"
            variant="ghost"
            onClick={() =>
              handleQuestion({ question: t('brand.home.assessmentQuestion') })
            }
          >
            <FileText aria-hidden />
            {t('brand.home.assessment')}
          </Button>
          <Button variant="ghost" asChild>
            <Link to="/settings/knowledge">
              <BookOpen aria-hidden />
              {t('settings.sources.label')}
            </Link>
          </Button>
        </div>
      </div>

      {/* Room for the most rows there can be (four 40px rows), filled from
          the bottom, so the logo above doesn't move as rows come and go. */}
      <div
        className="mb-3 flex w-full max-w-full flex-col justify-end sm:min-h-40"
        data-testid="hero-suggestions-slot"
      >
        <HeroSuggestions onAsk={(question) => handleQuestion({ question })} />
      </div>
    </div>
  );
}
