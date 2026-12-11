import { useRef, useState } from 'react';
import { Modal, Switch } from 'react-native';
import { messageOf } from '../../api/client';
import type { Availability, Mode } from '../../api/types';
import { useInterfaceText, useSession } from '../../auth/session';
import { useResource } from '../../hooks/useResource';
import { Button, Heading, Screen, State } from '../../ui/primitives';
import { SettingsGroup, SettingsRow } from '../../ui/settings';

const path = '/api/vinhgpt/llm';
export const modelNames: Record<Mode, string> = { auto: 'Tự động', qwen: 'Qwen', gemini: 'Gemini' };
const geminiStatus = {
  notConfigured: 'Máy chủ chưa cấu hình Gemini.',
  egressLocked: 'Gemini bị giới hạn bởi chính sách dữ liệu.',
  adminLocked: 'Quản trị viên đã khóa Gemini.',
  disabled: 'Gemini đang tắt.',
  unavailable: 'Gemini tạm thời không khả dụng.',
  approvalRequired: 'Tài khoản cần được cấp quyền Gemini.',
  approvalPending: 'Yêu cầu Gemini đang chờ duyệt.',
  accessDenied: 'Yêu cầu Gemini đã bị từ chối.',
  accessRevoked: 'Quyền Gemini đã bị thu hồi.',
  roleDisabled: 'Vai trò của tài khoản chưa được phép dùng Gemini.',
  optedOut: 'Tài khoản đang tắt Gemini Cloud.',
  ready: 'Gemini khả dụng.',
} satisfies Record<string, string>;
const englishGeminiStatus: Record<keyof typeof geminiStatus, string> = {
  notConfigured: 'Gemini is not configured on the server.',
  egressLocked: 'Gemini is restricted by the data policy.',
  adminLocked: 'The administrator has locked Gemini.',
  disabled: 'Gemini is disabled.',
  unavailable: 'Gemini is temporarily unavailable.',
  approvalRequired: 'This account needs approval to use Gemini.',
  approvalPending: 'The Gemini access request is awaiting review.',
  accessDenied: 'The Gemini access request was denied.',
  accessRevoked: 'Gemini access was revoked.',
  roleDisabled: 'This role is not allowed to use Gemini.',
  optedOut: 'This account has opted out of Gemini Cloud.',
  ready: 'Gemini is available.',
};

export function geminiStatusLabel(status: string, t: ReturnType<typeof useInterfaceText>, preserveUnknown = false) {
  if (!Object.hasOwn(geminiStatus, status) && preserveUnknown) return status;
  const key = Object.hasOwn(geminiStatus, status) ? status as keyof typeof geminiStatus : 'unavailable';
  return t(geminiStatus[key], englishGeminiStatus[key]);
}

const choices: readonly (Mode | null)[] = [null, 'auto', 'qwen', 'gemini'];
const localStatus = {
  ready: 'Đã cấu hình', connected: 'Đã kết nối', disabled: 'Đã tắt',
  notConfigured: 'Chưa cấu hình', unavailable: 'Không khả dụng',
};
const englishLocalStatus: Record<keyof typeof localStatus, string> = {
  ready: 'Configured', connected: 'Connected', disabled: 'Disabled',
  notConfigured: 'Not configured', unavailable: 'Unavailable',
};

export function AISettings({ refreshVersion }: { refreshVersion: number }) {
  const { api } = useSession();
  const t = useInterfaceText();
  const resource = useResource<Availability>(path, refreshVersion);
  const [busy, setBusy] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const [error, setError] = useState<string>();
  const data = resource.data;
  const prefs = data?.preferences;
  const permission = prefs?.permission;
  const status = permission === 'allowed' ? data?.gemini.status : permission;
  const defaultModelTitle = t('Mô hình trò chuyện mặc định', 'Default chat model');
  const serverDefault = t('Theo mặc định máy chủ', 'Use server default');
  const consentTitle = t('Cho phép sử dụng Gemini Cloud', 'Allow Gemini Cloud');
  const qwenStatus = data?.qwen.status;
  const qwenKey = qwenStatus && Object.hasOwn(localStatus, qwenStatus)
    ? qwenStatus as keyof typeof localStatus : 'unavailable';
  const displayModel = (mode: Mode) => mode === 'auto' ? t(modelNames.auto, 'Automatic') : modelNames[mode];

  async function update(changes?: { gemini_opt_in?: boolean; default_mode?: Mode | null }) {
    if (busy) return;
    setBusy(true);
    setError(undefined);
    try {
      await api.json<Availability>(changes ? path : `${path}/access/request`,
        changes ? { method: 'PATCH', body: changes } : { method: 'POST', body: {} });
      setChoosing(false);
      resource.reload();
    } catch (failure) {
      setChoosing(false);
      setError(messageOf(failure));
      resource.reload();
    } finally {
      setBusy(false);
    }
  }

  return <>
    <SettingsGroup title={t('Trí tuệ nhân tạo', 'Artificial intelligence')} icon="sparkles">
      {prefs && data ? <>
      <SettingsRow icon="sparkles" title={consentTitle}
        subtitle={status ? geminiStatusLabel(status, t) : undefined}>
        <Switch accessibilityLabel={consentTitle}
          accessibilityState={{ busy }}
          value={permission === 'allowed' && prefs.gemini_opt_in}
          disabled={busy || permission !== 'allowed'}
          onValueChange={checked => void update({ gemini_opt_in: checked })} />
      </SettingsRow>
      {permission === 'approvalRequired' || permission === 'accessDenied'
        ? <SettingsRow icon="account" title={t('Yêu cầu quyền Gemini', 'Request Gemini access')} divided disabled={busy}
          onPress={() => void update()} /> : null}
      <SettingsRow icon="sparkles" title={defaultModelTitle} divided
        value={displayModel(prefs.default_mode && data.user_selection ? prefs.default_mode : data.default_mode)}
        subtitle={data.user_selection ? (prefs.default_mode === null ? serverDefault : undefined)
          : t('Quản trị viên đã khóa lựa chọn mô hình', 'The administrator has locked model selection')}
        onPress={data.user_selection ? () => setChoosing(true) : undefined} disabled={busy} />
      <SettingsRow icon="info" title="Qwen" subtitle={data.qwen.model}
        value={t(localStatus[qwenKey], englishLocalStatus[qwenKey])} divided />
      <SettingsRow icon="info" title="Gemini Cloud" subtitle={data.gemini.model}
        value={data.gemini.status === 'ready' ? t(localStatus.ready, englishLocalStatus.ready) : undefined} divided />
      {choosing && data.user_selection ? <Modal animationType="slide" presentationStyle="formSheet"
        onRequestClose={() => { if (!busy) setChoosing(false); }}>
        <Screen>
          <Heading>{defaultModelTitle}</Heading>
          {choices.map(mode => <SettingsRow key={mode ?? 'server'} icon="sparkles" title={mode === null ? serverDefault : displayModel(mode)}
            selected={prefs.default_mode === mode} divided
            disabled={busy || (mode !== null && mode !== 'auto' && data[mode].status !== 'ready')}
            onPress={() => {
              if (mode === prefs.default_mode) setChoosing(false);
              else void update({ default_mode: mode });
            }} />)}
          <State busy={busy} error={error} />
          <Button title={t('Đóng', 'Close')} disabled={busy} onPress={() => setChoosing(false)} />
        </Screen>
      </Modal> : null}
      </> : null}
      {!prefs && !resource.busy && !resource.error ? <SettingsRow icon="info" title={t('Chưa có tùy chọn AI cho tài khoản này', 'This account has no AI preferences')} /> : null}
      {prefs ? <SettingsRow icon="shield" title={t('Chính sách sử dụng mô hình', 'Model usage policy')} divided
        subtitle={t('Gemini Cloud chỉ nhận nội dung được phép theo chính sách của trường.', 'Gemini Cloud receives only content permitted by the university policy.')} /> : null}
      {!choosing ? <State busy={resource.busy} error={error ?? resource.error} retry={resource.reload} /> : null}
      <TaskModelSettings refreshVersion={refreshVersion} />
    </SettingsGroup>
  </>;
}

type TaskPreferences = {
  allowed_task_model_ids?: string[];
  task_model_id?: string | null;
  instance_task_model_id?: string | null;
  task_model_unavailable?: boolean;
};

function TaskModelSettings({ refreshVersion }: { refreshVersion: number }) {
  const path = '/api/user/preferences';
  const { api } = useSession();
  const t = useInterfaceText();
  const resource = useResource<TaskPreferences>(path, refreshVersion);
  const [choosing, setChoosing] = useState(false);
  const [saving, setSaving] = useState(false);
  const lock = useRef(false);
  const [error, setError] = useState<string>();
  const data = resource.data;
  const choices = data?.allowed_task_model_ids;
  const label = t('Mô hình xử lý tác vụ', 'Task model');
  if (resource.error) return <State error={resource.error} retry={resource.reload} />;
  if (!data || !choices) return null;

  async function save(model: string | null) {
    if (lock.current) return;
    lock.current = true;
    setSaving(true);
    setError(undefined);
    try {
      await api.json(path, { method: 'PUT', body: { task_model_id: model } });
      resource.reload();
      setChoosing(false);
    } catch (failure) {
      setError(messageOf(failure));
    } finally {
      lock.current = false;
      setSaving(false);
    }
  }

  return <>
    <SettingsRow icon="sparkles" title={label} divided
      value={data.task_model_id ?? data.instance_task_model_id ?? t('Chưa có', 'None')}
      subtitle={data.task_model_unavailable ? t('Lựa chọn đã lưu hiện không khả dụng. Đang dùng cấu hình máy chủ.', 'Your saved model is unavailable. The server default is in use.')
        : t('Dùng cho tác vụ nền. Các mô hình ở đây được xử lý nội bộ.', 'Background tasks use models that run on campus servers.')}
      onPress={choices.length || data.task_model_unavailable ? () => { setError(undefined); setChoosing(true); } : undefined} />
    {choosing ? <Modal animationType="slide" presentationStyle="formSheet"
      onRequestClose={() => { if (!saving) setChoosing(false); }}>
      <Screen>
        <Heading>{label}</Heading>
        <SettingsRow icon="sparkles" title={t('Theo mặc định máy chủ', 'Use server default')} value={data.instance_task_model_id ?? undefined}
          selected={!data.task_model_id && !data.task_model_unavailable} disabled={saving} onPress={() => void save(null)} />
        {choices.map(model => <SettingsRow key={model} icon="sparkles" title={model} divided
          selected={data.task_model_id === model} disabled={saving} onPress={() => void save(model)} />)}
        <State busy={saving} error={error} />
        <Button title={t('Đóng', 'Close')} disabled={saving} onPress={() => setChoosing(false)} />
      </Screen>
    </Modal> : null}
  </>;
}
