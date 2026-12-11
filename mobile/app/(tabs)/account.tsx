import Constants from 'expo-constants';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Alert, Image, Modal, StyleSheet, View } from 'react-native';
import { messageOf } from '../../src/api/client';
import { checkServer, useInterfaceText, useSession } from '../../src/auth/session';
import { AISettings } from '../../src/features/chat/aiSettings';
import { VoiceSettings } from '../../src/features/chat/voiceSettings';
import { NotificationPreference } from '../../src/features/notifications/preference';
import { englishRoles, roleNames } from '../../src/features/files/catalog';
import { useWorkspace } from '../../src/state/workspace';
import { Button, Field, Heading, Label, Screen, State, styles } from '../../src/ui/primitives';
import { SettingsGroup, SettingsRow } from '../../src/ui/settings';
import { SettingsAppearance, SettingsInterfaceLanguage } from '../../src/ui/settingsAppearance';
import { useTheme } from '../../src/ui/theme';

export default function Account() {
  const { api, profile, endpoint, signOut, refresh } = useSession();
  const t = useInterfaceText();
  const { colors } = useTheme();
  const router = useRouter();
  const workspace = useWorkspace();
  const [error, setError] = useState<string>();
  const [changingPassword, setChangingPassword] = useState(false);
  const [connection, setConnection] = useState<string>();
  const [checking, setChecking] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [aiRevision, setAiRevision] = useState(0);
  const [helpOpen, setHelpOpen] = useState(false);
  const accountName = profile?.name?.trim() || profile?.email?.trim();

  async function reload() {
    setRefreshing(true);
    setAiRevision(value => value + 1);
    try { await refresh(); }
    finally { setRefreshing(false); }
  }

  async function deleteConversations() {
    if (deleting) return;
    setDeleting(true);
    setError(undefined);
    try {
      const result = await api.json<{ success: boolean }>('/api/delete_all_conversations', { method: 'POST' });
      if (!result.success) throw new Error(t('Không thể xóa hội thoại.', 'Could not delete conversations.'));
      workspace.open();
      Alert.alert(t('Đã xóa các hội thoại cá nhân', 'Personal conversations deleted'));
    } catch (failure) { setError(messageOf(failure)); }
    finally { setDeleting(false); }
  }

  return <Screen underHeader refresh={() => void reload()} refreshing={refreshing}>
    <SettingsGroup title={t('Tài khoản', 'Account')} icon="account">
      <SettingsRow icon="account" title={accountName || t('Tài khoản VinhUniGPT', 'VinhUniGPT account')}
        subtitle={[profile?.university_role ? t(roleNames[profile.university_role], englishRoles[profile.university_role]) : undefined, profile?.email].filter(Boolean).join(' · ')} />
      <SettingsRow icon="lock" title={t('Đổi mật khẩu', 'Change password')} divided onPress={() => setChangingPassword(true)} />
    </SettingsGroup>
    <SettingsGroup title={t('Giao diện', 'Appearance')} icon="appearance">
      <SettingsAppearance />
      <SettingsInterfaceLanguage />
    </SettingsGroup>
    <VoiceSettings />
    <AISettings refreshVersion={aiRevision} />
    <SettingsGroup title={t('Thông báo', 'Notifications')} icon="bell">
      <NotificationPreference />
      <SettingsRow icon="bell" title={t('Xem thông báo', 'View notifications')} divided={profile?.in_app_notifications !== undefined}
        onPress={() => router.push('/notifications')} />
    </SettingsGroup>
    <SettingsGroup title={t('Dữ liệu và bảo mật', 'Data and security')} icon="shield">
      <SettingsRow icon="history" title={t('Lịch sử hội thoại', 'Conversation history')} onPress={() => router.navigate('/history')} />
      <SettingsRow icon="trash" title={t('Xóa toàn bộ hội thoại cá nhân', 'Delete all personal conversations')} danger divided disabled={deleting || !accountName}
        onPress={() => Alert.alert(t('Xóa toàn bộ hội thoại cá nhân?', 'Delete all personal conversations?'),
          t(`Tài khoản đang đăng nhập là ${accountName}. Hội thoại cá nhân của tài khoản này sẽ bị xóa trên Web và iPhone. Kho tri thức và tài liệu được giữ. Không thể hoàn tác.`,
            `You are signed in as ${accountName}. This permanently deletes this account's personal conversations on Web and iPhone. Your knowledge base and documents are kept.`),
          [{ text: t('Hủy', 'Cancel'), style: 'cancel' }, { text: t('Xóa hội thoại', 'Delete conversations'), style: 'destructive', onPress: () => void deleteConversations() }])} />
      {profile?.university_role === 'admin' ? <SettingsRow icon="shield" title={t('Quản trị', 'Administration')} divided
        onPress={() => router.push('/admin')} /> : null}
    </SettingsGroup>
    <SettingsGroup title={t('Kết nối và hỗ trợ', 'Connection and support')} icon="wifi">
      <SettingsRow icon="wifi" title={checking ? t('Đang kiểm tra…', 'Checking…') : t('Kiểm tra kết nối', 'Test connection')} subtitle={connection}
        disabled={checking} onPress={() => {
          setChecking(true);
          setConnection(undefined);
          void checkServer(endpoint).then(() => setConnection(t('Máy chủ đã phản hồi qua HTTPS', 'The server responded over HTTPS')), failure => setConnection(messageOf(failure)))
            .finally(() => setChecking(false));
        }} />
      <SettingsRow icon="library" title={t('Hướng dẫn sử dụng', 'User guide')} divided onPress={() => setHelpOpen(true)} />
    </SettingsGroup>
    <SettingsGroup title={t('Giới thiệu', 'About')} icon="info">
      <View style={local.inset}>
        <View style={styles.row}>
          <Image source={require('../../assets/icon.png')} accessible={false} style={local.logo} />
          <View style={styles.flex}>
            <Label role="header">VinhUniGPT</Label>
            <Label quiet>{t('Phiên bản', 'Version')} {Constants.expoConfig?.version ?? '2.0.0'}</Label>
          </View>
        </View>
        <Label quiet>{t('Trợ lý trí tuệ nhân tạo hỗ trợ học tập, giảng dạy, quản lý và tra cứu tri thức của Trường Đại học Vinh.',
          'An AI assistant that supports learning, teaching, administration, and knowledge discovery at Vinh University.')}</Label>
      </View>
    </SettingsGroup>
    <View style={[local.signOut, { borderColor: colors.danger }]}>
      <SettingsRow icon="signout" title={t('Đăng xuất', 'Sign out')} danger onPress={() => Alert.alert(t('Đăng xuất khỏi VinhUniGPT?', 'Sign out of VinhUniGPT?'), undefined, [
        { text: t('Hủy', 'Cancel'), style: 'cancel' }, { text: t('Đăng xuất', 'Sign out'), style: 'destructive',
          onPress: () => void signOut().catch(failure => setError(messageOf(failure))) },
      ])} />
    </View>
    <State error={error} />
    {changingPassword ? <ChangePassword close={() => setChangingPassword(false)} /> : null}
    {helpOpen ? <Modal animationType="slide" presentationStyle="formSheet" onRequestClose={() => setHelpOpen(false)}>
      <Screen>
        <Heading>{t('Hướng dẫn sử dụng VinhUniGPT', 'Using VinhUniGPT')}</Heading>
        <Label>{t('Nêu rõ tên văn bản, điều khoản hoặc vấn đề cần tra cứu trong ô trò chuyện.', 'Enter the document, provision, or topic you want to look up in chat.')}</Label>
        <Label>{t('Chọn tài liệu bạn có quyền đọc từ Kho tri thức. Sau khi nhận câu trả lời, mở nguồn trích dẫn để đối chiếu với văn bản gốc.',
          'Select documents you can access in the Knowledge Base. Open the citations to verify the answer against the original documents.')}</Label>
        <Button title={t('Đóng', 'Close')} onPress={() => setHelpOpen(false)} />
      </Screen>
    </Modal> : null}
  </Screen>;
}

function ChangePassword({ close }: { close: () => void }) {
  const { api, signOut } = useSession();
  const t = useInterfaceText();
  const [current, setCurrent] = useState('');
  const [replacement, setReplacement] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const valid = !!current && replacement.length >= 12 && replacement === confirm;

  async function save() {
    if (!valid || busy) return;
    setBusy(true);
    setError(undefined);
    try {
      await api.json('/api/auth/local/password', {
        method: 'POST', body: { current_password: current, new_password: replacement },
      });
    } catch (failure) {
      setError(messageOf(failure));
      setBusy(false);
      return;
    }
    close();
    // Password replacement already revoked the server session.
    void signOut().catch(() => undefined);
  }

  return <Modal animationType="slide" presentationStyle="formSheet" onRequestClose={() => { if (!busy) close(); }}>
    <Screen underHeader>
      <Heading subtitle={t('Đổi mật khẩu sẽ kết thúc các phiên đang đăng nhập.', 'Changing your password ends all active sessions.')}>{t('Đổi mật khẩu', 'Change password')}</Heading>
      <Field label={t('Mật khẩu hiện tại', 'Current password')} textContentType="password" secureTextEntry editable={!busy}
        autoCapitalize="none" maxLength={128} value={current} onChangeText={setCurrent} />
      <Field label={t('Mật khẩu mới, ít nhất 12 ký tự', 'New password, at least 12 characters')} textContentType="newPassword" secureTextEntry editable={!busy}
        autoCapitalize="none" maxLength={128} value={replacement} onChangeText={setReplacement} />
      <Field label={t('Nhập lại mật khẩu mới', 'Confirm new password')} textContentType="newPassword" secureTextEntry editable={!busy}
        autoCapitalize="none" maxLength={128} value={confirm} onChangeText={setConfirm} />
      <State error={error} />
      <View style={styles.row}>
        <Button title={t('Lưu mật khẩu', 'Save password')} primary disabled={!valid || busy} onPress={() => void save()} />
        <Button title={t('Hủy', 'Cancel')} disabled={busy} onPress={close} />
      </View>
    </Screen>
  </Modal>;
}


const local = StyleSheet.create({
  inset: { gap: 8, padding: 13 },
  logo: { width: 48, height: 48, borderRadius: 12 },
  signOut: { borderRadius: 16, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden' },
});
