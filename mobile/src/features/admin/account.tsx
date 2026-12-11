import { useEffect, useState } from 'react';
import { AppState, View } from 'react-native';
import type { Role } from '../../api/types';
import { useInterfaceText } from '../../auth/session';
import { Button, Field, Label, styles } from '../../ui/primitives';
import { englishRoles, roleNames } from '../files/catalog';

export type AccountFormMode = 'create' | 'rename' | 'password';

export function AccountForm({ mode, initialUsername, busy, onClose, onSubmit }: {
  mode: AccountFormMode; initialUsername?: string; busy: boolean; onClose: () => void;
  onSubmit: (body: Record<string, unknown>) => void;
}) {
  const [username, setUsername] = useState(initialUsername ?? '');
  const t = useInterfaceText();
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [role, setRole] = useState<Role>('student');
  const withName = mode !== 'password';
  const withPassword = mode !== 'rename';
  const labels = { create: t('Tạo tài khoản', 'Create account'), rename: t('Lưu tên đăng nhập', 'Save username'), password: t('Đặt lại mật khẩu', 'Reset password') };
  const validPassword = password.length >= 12 && password === confirmation;

  useEffect(() => {
    const subscription = AppState.addEventListener('change', state => {
      if (state !== 'active') {
        setPassword('');
        setConfirmation('');
      }
    });
    return () => subscription.remove();
  }, []);

  return <View style={styles.field}>
    {withName ? <Field label={t('Tên đăng nhập', 'Username')} value={username} onChangeText={setUsername}
      autoCapitalize="none" autoCorrect={false} editable={!busy} maxLength={64} /> : null}
    {mode === 'create' ? <View style={styles.row}>
      {(Object.keys(roleNames) as Role[]).map(value => <Button key={value} title={t(roleNames[value], englishRoles[value])}
        selected={role === value} disabled={busy} onPress={() => setRole(value)} />)}
    </View> : null}
    {withPassword ? <>
      <Label quiet>{mode === 'password'
        ? t('Đặt lại mật khẩu sẽ thu hồi toàn bộ phiên đăng nhập của tài khoản.', 'Resetting the password revokes all sessions for this account.')
        : t('Nhập mật khẩu riêng với ít nhất 12 ký tự.', 'Enter a distinct password with at least 12 characters.')}</Label>
      <Field label={t('Mật khẩu mới', 'New password')} value={password} onChangeText={setPassword} secureTextEntry
        autoCapitalize="none" autoCorrect={false} editable={!busy} maxLength={128} />
      <Field label={t('Nhập lại mật khẩu', 'Confirm password')} value={confirmation} onChangeText={setConfirmation} secureTextEntry
        autoCapitalize="none" autoCorrect={false} editable={!busy} maxLength={128} />
      {confirmation && !validPassword ? <Label role="alert">{t('Hai mật khẩu phải trùng nhau và có ít nhất 12 ký tự.', 'The passwords must match and contain at least 12 characters.')}</Label> : null}
    </> : null}
    <View style={styles.row}>
      <Button title={labels[mode]} primary disabled={busy || (withName && !username.trim()) || (withPassword && !validPassword)}
        onPress={() => {
          const body = { ...(withName && { username: username.trim() }), ...(withPassword && { password }),
            ...(mode === 'create' && { role }) };
          if (withPassword) { setPassword(''); setConfirmation(''); }
          onSubmit(body);
        }} />
      <Button title={t('Hủy', 'Cancel')} disabled={busy} onPress={onClose} />
    </View>
  </View>;
}
