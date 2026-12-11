import { useState } from 'react';
import { Image, KeyboardAvoidingView, StyleSheet, View } from 'react-native';
import { checkServer, useSession } from '../src/auth/session';
import { messageOf } from '../src/api/client';
import { Button, Field, Heading, Label, Screen, State } from '../src/ui/primitives';

export default function SignIn() {
  const { endpoint, signIn, signOut, error, fixedEndpoint, refresh } = useSession();
  const [editedServer, setServer] = useState<string>();
  const server = editedServer ?? endpoint;
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [failure, setFailure] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [advanced, setAdvanced] = useState(false);
  const [visible, setVisible] = useState(false);
  const [checking, setChecking] = useState(false);
  const [connected, setConnected] = useState(false);
  async function submit() {
    if (busy) return;
    setBusy(true);
    setFailure(undefined);
    try { await signIn(server, username, password); }
    catch (requestError) { setFailure(messageOf(requestError)); }
    finally { setPassword(''); setBusy(false); }
  }
  return <KeyboardAvoidingView behavior="padding" style={local.flex}>
    <Screen>
      <View style={local.brand}>
        <Image source={require('../assets/splash.png')} style={local.mark} accessibilityIgnoresInvertColors />
        <Heading subtitle="Trợ lý AI của Trường Đại học Vinh">VinhUniGPT</Heading>
      </View>
      <View style={local.form}>
        <Field label="Tên đăng nhập" autoCapitalize="none" autoCorrect={false} textContentType="username"
          value={username} onChangeText={setUsername} editable={!busy} />
        <Field label="Mật khẩu" secureTextEntry={!visible} textContentType="password" value={password}
          onChangeText={setPassword} onSubmitEditing={() => { if (username && password) void submit(); }} editable={!busy} />
        <Button title={visible ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'} onPress={() => setVisible(!visible)} />
        <Button title={busy ? 'Đang đăng nhập…' : 'Đăng nhập'} primary disabled={busy || checking || !server.trim() || !username.trim() || !password}
          onPress={() => void submit()} />
      </View>
      <State busy={busy} error={failure ?? error} />
      <Button title={advanced ? 'Đóng cài đặt kết nối' : 'Cài đặt kết nối'} onPress={() => setAdvanced(!advanced)} />
      {advanced || !server ? <View style={local.form}>
        {fixedEndpoint ? <Label quiet>{server}</Label> : <Field label="Máy chủ VinhUniGPT" placeholder="https://máy-chủ"
          autoCapitalize="none" keyboardType="url" value={server} onChangeText={value => { setServer(value); setConnected(false); }}
          editable={!busy && !checking} />}
        <Button title={checking ? 'Đang kiểm tra…' : 'Kiểm tra kết nối'} disabled={checking || busy || !server.trim()}
          onPress={() => {
            setFailure(undefined);
            setChecking(true);
            void checkServer(server).then(() => setConnected(true), failure => setFailure(messageOf(failure)))
              .finally(() => setChecking(false));
          }} />
        {connected ? <Label quiet>Kết nối máy chủ đã xác nhận.</Label> : null}
      </View> : null}
      {error && endpoint ? <>
        <Button title="Kiểm tra lại phiên" onPress={() => void refresh()} />
        <Button title="Xóa phiên trên iPhone" onPress={() => void signOut().catch(e => setFailure(messageOf(e)))} />
      </> : null}
    </Screen>
  </KeyboardAvoidingView>;
}
const local = StyleSheet.create({ flex: { flex: 1 }, brand: { marginTop: 38, marginBottom: 18, gap: 12 },
  mark: { width: 60, height: 60 }, form: { gap: 10 } });
