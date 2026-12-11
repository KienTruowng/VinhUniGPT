import { type FormEvent, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import UniversitySourceApproval from './UniversitySourceApproval';

import apiClient from '../api/client';
import { Button } from '../components/ui/button';
import { Card } from '../components/ui/card';
import { SettingRow, SettingRows } from '../components/ui/setting-row';
import { Switch } from '../components/ui/switch';
import { Textarea } from '../components/ui/textarea';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../components/ui/select';
import {
  universityModes,
  type ProviderStatus,
  type UniversityMode,
  type UniversityModelAvailability,
} from '../conversation/universityModels';

const path = '/api/vinhgpt/admin/llm';
const toggles = [
  'gemini_enabled',
  'user_selection',
  'gemini_accepted',
  'auto_fallback_to_qwen',
  'public_questions_enabled',
] as const;
const egressOptions = {
  automatic: 'Automatic',
  always_on: 'Always On',
  locked: 'Locked',
} as const;
const accessOptions = {
  self_service: 'Self-service',
  admin_approval: 'Admin Approval',
  locked: 'Locked',
} as const;
const roleOptions = {
  student: 'Student',
  staff: 'Faculty and staff',
  admin: 'Administrator',
} as const;
type Role = keyof typeof roleOptions;
const lists = [
  'approved_question_hashes',
  'approved_passage_hashes',
  'approved_history_hashes',
] as const;
type Policy = Record<(typeof toggles)[number], boolean> &
  Record<(typeof lists)[number], string[]> & {
    default_mode: UniversityMode;
    gemini_model: string;
    qwen_enabled: boolean;
    policy_version: number;
    egress_mode: keyof typeof egressOptions;
    access_mode: keyof typeof accessOptions;
    gemini_roles: Role[];
  };
type PolicyResponse = {
  policy: Policy;
  availability: UniversityModelAvailability;
  gemini_models: string[];
};

export default function UniversityLLMSettings({ token }: { token: string }) {
  const { t } = useTranslation();
  const [data, setData] = useState<PolicyResponse>();
  const [notice, setNotice] = useState<
    | 'loadFailed'
    | 'saveFailed'
    | 'saved'
    | 'checkFailed'
    | 'questionHashAdded'
    | 'questionHashFailed'
  >();
  const [approvalQuestion, setApprovalQuestion] = useState('');
  const [busy, setBusy] = useState(false);
  const [probe, setProbe] =
    useState<Record<'qwen' | 'gemini', ProviderStatus>>();

  useEffect(() => {
    const controller = new AbortController();
    apiClient
      .get(path, token, {}, controller.signal)
      .then(async (response) => {
        if (!response.ok) throw new Error('llm_policy_unavailable');
        const payload: PolicyResponse = await response.json();
        if (!controller.signal.aborted) setData(payload);
      })
      .catch(() => {
        if (!controller.signal.aborted) setNotice('loadFailed');
      });
    return () => controller.abort();
  }, [token]);

  if (!data)
    return (
      <p role="status">
        {notice
          ? t('admin.university.models.loadFailed')
          : t('universityLLM.loading')}
      </p>
    );
  const { policy, availability } = data;
  const edit = (changes: Partial<Policy>) => {
    setData({ ...data, policy: { ...policy, ...changes } });
    setNotice(undefined);
  };

  const addQuestionApproval = async () => {
    setBusy(true);
    try {
      const bytes = new TextEncoder().encode(approvalQuestion);
      const digest = await crypto.subtle.digest('SHA-256', bytes);
      const hash = Array.from(new Uint8Array(digest), (value) =>
        value.toString(16).padStart(2, '0'),
      ).join('');
      setData((current) => {
        if (!current) return current;
        const hashes = current.policy.approved_question_hashes;
        return {
          ...current,
          policy: {
            ...current.policy,
            approved_question_hashes: hashes.includes(hash)
              ? hashes
              : [...hashes, hash],
          },
        };
      });
      setApprovalQuestion('');
      setNotice('questionHashAdded');
    } catch {
      setNotice('questionHashFailed');
    } finally {
      setBusy(false);
    }
  };

  const save = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    try {
      const sanitized = { ...policy };
      for (const key of lists)
        sanitized[key] = [
          ...new Set(policy[key].map((hash) => hash.trim()).filter(Boolean)),
        ];
      const response = await apiClient.put(path, sanitized, token);
      if (!response.ok) throw new Error('llm_policy_save_failed');
      setData(await response.json());
      setProbe(undefined);
      setNotice('saved');
    } catch {
      setNotice('saveFailed');
    } finally {
      setBusy(false);
    }
  };

  const check = async () => {
    setBusy(true);
    setNotice(undefined);
    try {
      const response = await apiClient.post(`${path}/check`, {}, token);
      if (!response.ok) throw new Error('llm_policy_check_failed');
      setProbe(await response.json());
    } catch {
      setNotice('checkFailed');
    } finally {
      setBusy(false);
    }
  };

  const lock = async () => {
    setBusy(true);
    try {
      const response = await apiClient.post(`${path}/lock`, {}, token);
      if (!response.ok) throw new Error('llm_policy_lock_failed');
      setData(await response.json());
      setNotice('saved');
      setProbe(undefined);
    } catch {
      setNotice('saveFailed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card padding="sm">
      <h2 className="text-lg font-semibold">
        {t('admin.university.models.title')}
      </h2>
      <form className="flex flex-col gap-3" onSubmit={save}>
        <SettingRows>
          <SettingRow
            label="Gemini egress"
            description="Both active modes require the deployment gateway and approved content."
          >
            <Select
              value={policy.egress_mode}
              onValueChange={(value) =>
                edit({ egress_mode: value as Policy['egress_mode'] })
              }
              disabled={busy}
            >
              <SelectTrigger size="field">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {Object.entries(egressOptions).map(([value, label]) => (
                  <SelectItem key={value} value={value}>
                    {label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </SettingRow>
          <SettingRow label="Gemini access">
            <Select
              value={policy.access_mode}
              onValueChange={(value) =>
                edit({ access_mode: value as Policy['access_mode'] })
              }
              disabled={busy}
            >
              <SelectTrigger size="field">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {Object.entries(accessOptions).map(([value, label]) => (
                  <SelectItem key={value} value={value}>
                    {label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </SettingRow>
          {(Object.keys(roleOptions) as Role[]).map((role) => (
            <SettingRow key={role} label={roleOptions[role]}>
              <Switch
                checked={policy.gemini_roles.includes(role)}
                disabled={busy}
                onCheckedChange={(checked) =>
                  edit({
                    gemini_roles: checked
                      ? [...policy.gemini_roles, role]
                      : policy.gemini_roles.filter((item) => item !== role),
                  })
                }
              />
            </SettingRow>
          ))}
        </SettingRows>
        <div className="flex flex-wrap items-center gap-2">
          <span>{t('admin.university.models.defaultMode')}</span>
          <Select
            value={policy.default_mode}
            onValueChange={(value) =>
              edit({ default_mode: value as UniversityMode })
            }
          >
            <SelectTrigger
              aria-label={t('admin.university.models.defaultMode')}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {universityModes.map((mode) => (
                <SelectItem key={mode} value={mode}>
                  {t(`universityLLM.mode.${mode}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select
            value={policy.gemini_model}
            onValueChange={(value) =>
              edit({ gemini_model: value, gemini_accepted: false })
            }
          >
            <SelectTrigger aria-label={t('universityLLM.mode.gemini')}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {data.gemini_models.map((model) => (
                <SelectItem key={model} value={model}>
                  {model}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <ul className="text-muted-foreground text-sm">
          {(['qwen', 'gemini'] as const).map((provider) => (
            <li key={provider}>
              {t(
                `universityLLM.status.${probe?.[provider] ?? availability[provider].status}`,
                {
                  provider:
                    availability[provider].model ||
                    t(`universityLLM.mode.${provider}`),
                },
              )}
            </li>
          ))}
        </ul>
        <SettingRows>
          {toggles.map((key) => (
            <SettingRow key={key} label={t(`admin.university.models.${key}`)}>
              <Switch
                checked={policy[key]}
                disabled={busy}
                onCheckedChange={(checked) => edit({ [key]: checked })}
              />
            </SettingRow>
          ))}
        </SettingRows>
        <p className="text-muted-foreground text-sm">
          {t('admin.university.models.approvalHelp')}
        </p>
        <label className="flex flex-col gap-1 text-sm">
          {t('admin.university.models.questionToApprove')}
          <Textarea
            size="sm"
            rows={2}
            maxLength={24000}
            value={approvalQuestion}
            onChange={(event) => setApprovalQuestion(event.target.value)}
            disabled={busy}
          />
        </label>
        <div>
          <Button
            variant="outline"
            type="button"
            disabled={busy || !approvalQuestion.trim()}
            onClick={() => void addQuestionApproval()}
          >
            {t('admin.university.models.addQuestionHash')}
          </Button>
        </div>
        {lists.map((key) => (
          <label key={key} className="flex flex-col gap-1 text-sm">
            {t(`admin.university.models.${key}`)}
            <Textarea
              size="sm"
              rows={2}
              maxLength={32500}
              spellCheck={false}
              value={policy[key].join('\n')}
              onChange={(event) =>
                edit({ [key]: event.target.value.split('\n') })
              }
            />
          </label>
        ))}
        <UniversitySourceApproval token={token} />
        <div className="flex flex-wrap gap-2">
          <Button type="submit" disabled={busy}>
            {t('admin.university.save')}
          </Button>
          <Button
            type="button"
            variant="destructive-outline"
            disabled={busy}
            onClick={() => void lock()}
          >
            Lock Gemini now
          </Button>
          <Button
            variant="outline"
            type="button"
            disabled={busy}
            onClick={() => void check()}
          >
            {t('admin.university.healthCheck')}
          </Button>
        </div>
        {notice && (
          <p role="status">{t(`admin.university.models.${notice}`)}</p>
        )}
      </form>
    </Card>
  );
}
