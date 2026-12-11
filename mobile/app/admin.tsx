import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Alert, Switch, View } from 'react-native';
import { encode, messageOf } from '../src/api/client';
import type { Availability, Mode, Role, Status } from '../src/api/types';
import { useInterfaceText, useSession } from '../src/auth/session';
import { AccountForm, type AccountFormMode } from '../src/features/admin/account';
import { geminiStatusLabel } from '../src/features/chat/aiSettings';
import { englishRoles, englishStatuses, roleNames, statuses } from '../src/features/files/catalog';
import { useResource } from '../src/hooks/useResource';
import { Button, Card, Field, Heading, Label, Screen, State, styles } from '../src/ui/primitives';

type Panel = 'dashboard' | 'accounts' | 'documents' | 'audit';
const panels: Record<Panel, readonly [string, string]> = {
  dashboard: ['Tổng quan', 'Overview'], accounts: ['Tài khoản', 'Accounts'],
  documents: ['Tài liệu', 'Documents'], audit: ['Nhật ký', 'Audit log'],
};
const base = '/api/vinhgpt/admin';
type AdminData = {
  accounts?: number; questions?: number; documents?: Record<string, number>;
  users?: { user_id: string; username?: string; role: Role; active: boolean; gemini_access?: string }[];
  sources?: { id: string; name: string; status: Status; in_library: boolean; can_reingest: boolean }[];
  events?: { id: string; event: string; created_at: string }[];
  has_more?: boolean;
};
const egressOptions = { automatic: ['Tự động', 'Automatic'], always_on: ['Luôn sẵn sàng', 'Always available'], locked: ['Khóa', 'Locked'] } as const;
const accessOptions = { self_service: ['Tự đăng ký', 'Self-service'], admin_approval: ['Quản trị duyệt', 'Administrator approval'], locked: ['Khóa', 'Locked'] } as const;
const modelModes: Record<Mode, readonly [string, string]> = { auto: ['Tự động', 'Automatic'], qwen: ['Qwen', 'Qwen'], gemini: ['Gemini', 'Gemini'] };
type AdminPolicy = {
  availability: Availability;
  gemini_models: string[];
  policy: Record<string, unknown> & {
    gemini_roles: Role[];
    egress_mode: keyof typeof egressOptions;
    access_mode: keyof typeof accessOptions;
    gemini_model: string;
    default_mode: Mode;
    auto_fallback_to_qwen: boolean;
    public_questions_enabled?: boolean;
    user_selection: boolean;
  };
};
type Usage = { days: number; models: { model_id: string; provider?: 'gemini' | 'qwen'; calls: number;
  prompt_tokens: number; generated_tokens: number; recorded_outcomes: number; failed: number;
  p50_ms?: number | null; p95_ms: number | null; latency_samples: number; ttft_p50_ms: number | null;
  ttft_p95_ms?: number | null; fallback_calls?: number; reported_calls?: number;
  estimated_calls?: number; unknown_token_calls?: number }[] };
const milliseconds = (value: number | null | undefined) => value == null ? '—' : `${value} ms`;

export default function Admin() {
  const { profile, api } = useSession();
  const t = useInterfaceText();
  const router = useRouter();
  const [panel, setPanel] = useState<Panel>('dashboard');
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(0);
  const [notice, setNotice] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [editor, setEditor] = useState<{ mode: AccountFormMode; id?: string }>();
  const [probe, setProbe] = useState<{ qwen: string; gemini: string }>();
  const allowed = profile?.university_role === 'admin';
  const local = profile?.user_id.startsWith('vinh-local:');
  const paths = { dashboard: `${base}/overview`, accounts: `${base}/users?q=${encode(query)}`,
    documents: `${base}/sources?limit=25&offset=${page * 25}&q=${encode(query)}`,
    audit: `/api/admin/audit?page_size=25&page=${page + 1}` };
  const resource = useResource<AdminData>(allowed ? paths[panel] : null);
  const health = useResource<Record<string, boolean>>(allowed && panel === 'dashboard' ? `${base}/health` : null);
  const policy = useResource<AdminPolicy>(allowed && panel === 'dashboard' ? `${base}/llm` : null);
  const usage = useResource<Usage>(allowed && panel === 'dashboard' ? `${base}/llm/usage` : null);
  if (!allowed) return <Screen><State error={t('Cần quyền quản trị VinhUniGPT.', 'VinhUniGPT administrator access is required.')} /></Screen>;

  async function execute(path: string, method: 'PUT' | 'POST' | 'DELETE', body?: Record<string, unknown>) {
    if (busy) return;
    setBusy(true);
    setNotice(undefined);
    try {
      await api.json(path, { method, body });
      (panel === 'dashboard' ? policy : resource).reload();
      setNotice(t('Máy chủ đã lưu thay đổi.', 'Changes saved.'));
      setEditor(undefined);
    } catch (failure) {
      setNotice(messageOf(failure));
      (panel === 'dashboard' ? policy : resource).reload();
    } finally { setBusy(false); }
  }

  function savePolicy(changes: Partial<AdminPolicy['policy']>) {
    if (policy.data) void execute(`${base}/llm`, 'PUT', { ...policy.data.policy, ...changes });
  }

  async function checkProviders() {
    if (busy) return;
    setBusy(true);
    setNotice(undefined);
    setProbe(undefined);
    try {
      setProbe(await api.json(`${base}/llm/check`, { method: 'POST', body: {} }));
    } catch (failure) { setNotice(messageOf(failure)); }
    finally { setBusy(false); }
  }

  async function update(source: NonNullable<AdminData['sources']>[number], action: 'reingest' | 'unpublish') {
    if (busy) return;
    setBusy(true);
    setNotice(undefined);
    try {
      if (action === 'reingest') await api.json('/api/sources/reingest', { method: 'POST', body: { source_id: source.id } });
      else await api.json(`${base}/library/${encode(source.id)}`, { method: 'PUT', body: { published: false } });
      setNotice(t('Đã gửi yêu cầu tới máy chủ.', 'Request sent to the server.'));
      resource.reload();
    } catch (failure) { setNotice(messageOf(failure)); }
    finally { setBusy(false); }
  }
  function confirm(source: NonNullable<AdminData['sources']>[number], action: 'reingest' | 'unpublish') {
    const label = action === 'reingest' ? t('Lập chỉ mục lại', 'Reindex') : t('Thu hồi công bố', 'Unpublish');
    Alert.alert(`${label}?`, source.name, [{ text: t('Hủy', 'Cancel'), style: 'cancel' },
      { text: label, style: action === 'unpublish' ? 'destructive' : 'default', onPress: () => void update(source, action) }]);
  }
  const setQueryAndPage = () => { setQuery(search.trim()); setPage(0); };
  return <Screen refresh={() => { resource.reload(); health.reload(); policy.reload(); usage.reload(); }}>
    <Heading>{t('Quản trị', 'Administration')}</Heading>
    <View style={styles.row}>{(Object.keys(panels) as Panel[]).map(item =>
      <Button key={item} title={t(...panels[item])} selected={item === panel}
        disabled={busy}
        onPress={() => { setPanel(item); setPage(0); setNotice(undefined); setEditor(undefined); }} />)}</View>
    {(panel === 'accounts' || panel === 'documents') ? <View style={styles.field}>
      <Field label={t('Tìm kiếm theo tên', 'Search by name')} value={search} onChangeText={setSearch} maxLength={128} onSubmitEditing={setQueryAndPage} />
      <Button title={t('Tìm kiếm', 'Search')} onPress={setQueryAndPage} />
    </View> : null}
    {panel === 'accounts' && local ? editor?.mode === 'create' ? <Card>
      <AccountForm mode="create" busy={busy} onClose={() => setEditor(undefined)}
        onSubmit={body => void execute(`${base}/users`, 'POST', body)} />
    </Card> : <Button title={t('Tạo tài khoản nội bộ', 'Create local account')} disabled={busy || Boolean(editor)}
      onPress={() => setEditor({ mode: 'create' })} /> : null}
    <State busy={resource.busy} error={resource.error} retry={resource.reload} />
    {panel === 'dashboard' && resource.data ? <>
      <Card>
        <Label>{t('Tài khoản', 'Accounts')} · {resource.data.accounts ?? 0}</Label>
        <Label>{t('Câu hỏi đã lưu', 'Saved questions')} · {resource.data.questions ?? 0}</Label>
        {Object.entries(resource.data.documents ?? {}).map(([status, count]) => <Label key={status}>
          {t(statuses[status as Status] ?? status, englishStatuses[status as Status] ?? status)} · {count}</Label>)}
        <Button title={t('Đề nghị chờ duyệt', 'Pending publication requests')} primary onPress={() => router.push('/proposals')} />
      </Card>
      <Card>
        <Label role="header">{t('Trạng thái hệ thống', 'System status')}</Label>
        <State busy={health.busy} error={health.error} />
        {Object.entries(health.data ?? {}).map(([name, active]) => <Label key={name}>{name} · {active ? t('Hoạt động', 'Active') : t('Gián đoạn', 'Unavailable')}</Label>)}
        <State busy={policy.busy} error={policy.error} />
        {policy.data ? <>
          <Label>Qwen · {policy.data.availability.qwen.model}</Label>
          <Label>Gemini · {geminiStatusLabel(policy.data.availability.gemini.status, t)}</Label>
          <Label quiet>{policy.data.availability.gemini.accepted_for_auto ? t('Auto được phép xét Gemini.', 'Auto can consider Gemini.') : t('Auto ưu tiên xử lý nội bộ.', 'Auto prefers campus processing.')}</Label>
          <Button title={t('Kiểm tra kết nối mô hình', 'Check model connectivity')} disabled={busy} onPress={() => void checkProviders()} />
          {probe ? <Label quiet>Qwen · {geminiStatusLabel(probe.qwen, t, true)} | Gemini · {geminiStatusLabel(probe.gemini, t, true)}</Label> : null}
          <Label role="header">{t('Mô hình mặc định', 'Default model')}</Label>
          <View style={styles.row}>{(Object.keys(modelModes) as Mode[]).map(value =>
            <Button key={value} title={t(...modelModes[value])} selected={policy.data?.policy.default_mode === value} disabled={busy}
              onPress={() => savePolicy({ default_mode: value })} />)}</View>
          <Label role="header">{t('Mô hình Gemini ưu tiên', 'Preferred Gemini model')}</Label>
          <View style={styles.row}>{policy.data.gemini_models.map(value =>
            <Button key={value} title={value} selected={policy.data?.policy.gemini_model === value} disabled={busy}
              onPress={() => savePolicy({ gemini_model: value })} />)}</View>
          <View style={styles.row}>
            <View style={styles.flex}><Label>{t('Cho phép người dùng chọn mô hình', 'Allow users to choose a model')}</Label></View>
            <Switch accessibilityLabel={t('Cho phép người dùng chọn mô hình', 'Allow users to choose a model')} disabled={busy}
              value={policy.data.policy.user_selection} onValueChange={user_selection => savePolicy({ user_selection })} />
          </View>
          <View style={styles.row}>
            <View style={styles.flex}><Label>{t('Dự phòng Qwen cho Auto', 'Use Qwen as the fallback for Auto')}</Label></View>
            <Switch accessibilityLabel={t('Dự phòng Qwen cho Auto', 'Use Qwen as the fallback for Auto')} disabled={busy}
              value={policy.data.policy.auto_fallback_to_qwen} onValueChange={auto_fallback_to_qwen => savePolicy({ auto_fallback_to_qwen })} />
          </View>
          <View style={styles.row}>
            <View style={styles.flex}><Label>{t('Câu hỏi công khai cho tài khoản được duyệt riêng', 'Public questions for individually approved accounts')}</Label></View>
            <Switch accessibilityLabel={t('Câu hỏi công khai cho tài khoản được duyệt riêng', 'Public questions for individually approved accounts')} disabled={busy}
              value={policy.data.policy.public_questions_enabled ?? false}
              onValueChange={public_questions_enabled => savePolicy({ public_questions_enabled })} />
          </View>
          <Label role="header">{t('Quyền Gemini', 'Gemini access')}</Label>
          <View style={styles.row}>{(Object.keys(accessOptions) as (keyof typeof accessOptions)[]).map(value =>
            <Button key={value} title={t(accessOptions[value][0], accessOptions[value][1])} selected={policy.data?.policy.access_mode === value} disabled={busy}
              onPress={() => savePolicy({ access_mode: value })} />)}</View>
          {(Object.keys(roleNames) as Role[]).map(role => <View key={role} style={styles.row}>
            <View style={styles.flex}><Label>{t(roleNames[role], englishRoles[role])}</Label></View>
            <Switch accessibilityLabel={t(`Cho phép Gemini cho ${roleNames[role]}`, `Allow Gemini for ${englishRoles[role]}`)} disabled={busy}
              value={policy.data?.policy.gemini_roles?.includes(role) ?? false} onValueChange={enabled => {
                const roles = policy.data?.policy.gemini_roles ?? [];
                savePolicy({ gemini_roles: enabled ? [...roles, role] : roles.filter(value => value !== role) });
              }} />
          </View>)}
          <Label role="header">{t('Kết nối ra Gemini', 'Gemini outbound access')}</Label>
          <View style={styles.row}>{(Object.keys(egressOptions) as (keyof typeof egressOptions)[]).map(value =>
            <Button key={value} title={t(egressOptions[value][0], egressOptions[value][1])} selected={policy.data?.policy.egress_mode === value} disabled={busy}
              onPress={() => value === 'locked' ? void execute(`${base}/llm/lock`, 'POST', {}) : savePolicy({ egress_mode: value })} />)}</View>
        </> : null}
      </Card>
      <Card>
        <Label role="header">{t('Sử dụng AI', 'AI usage')} {usage.data ? t(`· ${usage.data.days} ngày qua`, `· Last ${usage.data.days} days`) : ''}</Label>
        <State busy={usage.busy} error={usage.error} retry={usage.reload}
          empty={usage.data && !usage.data.models.length ? t('Chưa ghi nhận lượt gọi mô hình.', 'No model calls have been recorded.') : undefined} />
        {usage.data?.models.map(model => <View key={model.model_id} style={styles.field}>
          <Label role="header">{model.model_id}</Label>
          {model.provider ? <Label quiet>{model.provider === 'gemini' ? 'Gemini' : 'Qwen / Ollama'}</Label> : null}
          <Label>{model.calls} {t('lượt', 'calls')} · {model.prompt_tokens} {t('token vào', 'input tokens')} · {model.generated_tokens} {t('token ra', 'output tokens')}</Label>
          <Label quiet>{t('Lỗi trên số lượt đo được', 'Failures among recorded calls')} · {model.recorded_outcomes ? `${model.failed}/${model.recorded_outcomes}` : '—'}</Label>
          <Label quiet>{t('Nhà cung cấp p50 / p95', 'Provider p50 / p95')} · {milliseconds(model.p50_ms)} / {milliseconds(model.p95_ms)} ({model.latency_samples} {t('mẫu', 'samples')})</Label>
          <Label quiet>{t('Token đầu p50 / p95', 'First token p50 / p95')} · {milliseconds(model.ttft_p50_ms)} / {milliseconds(model.ttft_p95_ms)}</Label>
          {model.reported_calls !== undefined ? <Label quiet>{t('Nhà cung cấp báo / ước tính / chưa rõ', 'Provider-reported / estimated / unknown')} · {model.reported_calls} / {model.estimated_calls} / {model.unknown_token_calls}</Label> : null}
          {model.fallback_calls !== undefined ? <Label quiet>{t('Lượt gọi dự phòng ghi nhận', 'Recorded fallback calls')} · {model.fallback_calls}</Label> : null}
        </View>)}
        {usage.data?.models.length ? <Label quiet>{t('Token có thể là số ước tính khi nhà cung cấp không báo cáo.', 'Token counts may be estimated if the provider does not report them.')}</Label> : null}
      </Card>
    </> : null}
    {resource.data?.users?.map(person => <Card key={person.user_id}>
      <Label>{person.username || person.user_id}</Label>
      <Label quiet>{roleNames[person.role] ? t(roleNames[person.role], englishRoles[person.role]) : t('Chưa cấp vai trò', 'No role assigned')} · {person.active ? t('Hoạt động', 'Active') : t('Tạm khóa', 'Suspended')}</Label>
      {person.active && person.gemini_access ? <View style={styles.row}>
        <View style={styles.flex}><Label>{person.gemini_access === 'pending' ? t('Yêu cầu Gemini đang chờ duyệt', 'Gemini request pending') : t('Cấp quyền Gemini', 'Grant Gemini access')}</Label></View>
        <Switch accessibilityLabel={t('Cấp quyền Gemini', 'Grant Gemini access')} disabled={busy} value={person.gemini_access === 'granted'}
          onValueChange={enabled => void execute(`${base}/llm/access/${encode(person.user_id)}`, 'PUT',
            { access: enabled ? 'granted' : 'revoked' })} />
        {person.gemini_access === 'pending' ? <Button title={t('Từ chối', 'Deny')} disabled={busy}
          onPress={() => void execute(`${base}/llm/access/${encode(person.user_id)}`, 'PUT', { access: 'denied' })} /> : null}
      </View> : null}
      {profile?.user_id !== person.user_id && person.username ? <View style={styles.row}>
        <View style={styles.flex}><Label>{t('Tài khoản hoạt động', 'Account active')}</Label></View>
        <Switch accessibilityLabel={t('Tài khoản hoạt động', 'Account active')} value={person.active} disabled={busy}
          onValueChange={active => Alert.alert(active ? t('Mở tài khoản?', 'Reactivate account?') : t('Khóa tài khoản và thu hồi các phiên?', 'Suspend the account and revoke its sessions?'),
            person.username, [{ text: t('Hủy', 'Cancel'), style: 'cancel' }, { text: t('Xác nhận', 'Confirm'), onPress: () =>
              void execute(`${base}/users/${encode(person.user_id)}/active`, 'PUT', { active }) }])} />
      </View> : null}
      {local && person.user_id.startsWith('vinh-local:') && person.username ? <>
        {editor?.id === person.user_id && editor.mode !== 'create' ? <AccountForm
          key={editor.mode} mode={editor.mode} initialUsername={person.username} busy={busy}
          onClose={() => setEditor(undefined)} onSubmit={body => void execute(
            `${base}/users/${encode(person.user_id)}${editor.mode === 'password' ? '/password' : ''}`, 'PUT', body)} />
          : <View style={styles.row}>
            <Button title={t('Sửa tên đăng nhập', 'Edit username')} disabled={busy || Boolean(editor)}
              onPress={() => setEditor({ mode: 'rename', id: person.user_id })} />
            {profile.user_id !== person.user_id ? <>
              <Button title={t('Đặt lại mật khẩu', 'Reset password')} disabled={busy || Boolean(editor)}
                onPress={() => setEditor({ mode: 'password', id: person.user_id })} />
              <Button title={t('Thu hồi phiên', 'Revoke sessions')} danger disabled={busy || Boolean(editor)} onPress={() =>
                Alert.alert('Thu hồi mọi phiên?', person.username, [{ text: t('Hủy', 'Cancel'), style: 'cancel' },
                  { text: t('Thu hồi', 'Revoke'), style: 'destructive', onPress: () =>
                    void execute(`${base}/users/${encode(person.user_id)}/sessions`, 'DELETE') }])} />
            </> : null}
          </View>}
        {profile.user_id !== person.user_id ? <>
          <Label quiet>{t('Vai trò trong trường', 'University role')}</Label>
          <View style={styles.row}>{(Object.keys(roleNames) as Role[]).map(role =>
            <Button key={role} title={t(roleNames[role], englishRoles[role])} selected={role === person.role}
              disabled={busy || Boolean(editor) || role === person.role} onPress={() =>
                Alert.alert(t('Đổi vai trò?', 'Change role?'), `${person.username} · ${t(roleNames[role], englishRoles[role])}`, [{ text: t('Hủy', 'Cancel'), style: 'cancel' },
                  { text: t('Xác nhận', 'Confirm'), onPress: () =>
                    void execute(`${base}/users/${encode(person.user_id)}/role`, 'PUT', { role }) }])} />)}</View>
        </> : null}
      </> : null}
    </Card>)}
    {resource.data?.sources?.map(source => <Card key={source.id}>
      <Label>{source.name}</Label>
      <Label quiet>{t(statuses[source.status], englishStatuses[source.status])} · {source.in_library ? t('Đã công bố', 'Published') : t('Cá nhân', 'Personal')}</Label>
      <View style={styles.row}>
        {source.can_reingest ? <Button title={t('Lập chỉ mục lại', 'Reindex')} disabled={busy || source.status === 'processing'}
          onPress={() => confirm(source, 'reingest')} /> : null}
        {source.in_library ? <Button title={t('Thu hồi công bố', 'Unpublish')} danger disabled={busy}
          onPress={() => confirm(source, 'unpublish')} /> : null}
      </View>
    </Card>)}
    {resource.data?.events?.map(event => <Card key={event.id}>
      <Label>{event.event}</Label><Label quiet>{new Date(event.created_at).toLocaleString(t('vi-VN', 'en-US'))}</Label>
    </Card>)}
    {resource.data && ((panel === 'accounts' && !resource.data.users?.length) || (panel === 'documents' && !resource.data.sources?.length) ||
      (panel === 'audit' && !resource.data.events?.length)) ? <State empty={t('Chưa có kết quả.', 'No results.')} /> : null}
    {notice ? <Label role="alert">{notice}</Label> : null}
    <View style={styles.row}>
      {page > 0 ? <Button title={t('Trang trước', 'Previous page')} onPress={() => setPage(value => value - 1)} /> : null}
      {resource.data?.has_more ? <Button title={t('Trang sau', 'Next page')} onPress={() => setPage(value => value + 1)} /> : null}
    </View>
  </Screen>;
}
