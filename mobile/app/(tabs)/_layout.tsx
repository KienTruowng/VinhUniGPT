import { Tabs, usePathname, useRouter } from 'expo-router';
import { useState } from 'react';
import { Keyboard, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useInterfaceText } from '../../src/auth/session';
import { ChatDrawer } from '../../src/features/chat/drawer';
import { useWorkspace } from '../../src/state/workspace';
import { appHeaderHeight, IconButton, Label } from '../../src/ui/primitives';
import { useTheme } from '../../src/ui/theme';

export default function TabLayout() {
  const route = usePathname();
  const router = useRouter();
  const workspace = useWorkspace();
  const t = useInterfaceText();
  const { colors } = useTheme();
  const [drawer, setDrawer] = useState(false);
  const account = route === '/account';

  function newChat() {
    Keyboard.dismiss();
    workspace.startChat();
    router.navigate('/chat');
  }

  return <View style={[local.shell, { backgroundColor: colors.background }]}>
    {route !== '/chat' ? <SafeAreaView edges={['top', 'left', 'right']}>
      <View style={[local.header, { borderColor: colors.border }]}>
        {account
          ? <View style={local.spacer} />
          : <IconButton icon="menu" title={t('Mở điều hướng', 'Open navigation')} onPress={() => { Keyboard.dismiss(); setDrawer(true); }} />}
        <Label role="header">{account ? t('Cài đặt', 'Settings') : 'VinhUniGPT'}</Label>
        {account
          ? <IconButton icon="close" title={t('Đóng cài đặt', 'Close settings')} onPress={() => {
            if (router.canGoBack()) router.back();
            else router.navigate('/chat');
          }} />
          : <IconButton icon="compose" title={t('Chat mới', 'New chat')} onPress={newChat} />}
      </View>
    </SafeAreaView> : null}
    <Tabs tabBar={() => null} backBehavior="history" screenOptions={{ headerShown: false }}>
      <Tabs.Screen name="index" />
      <Tabs.Screen name="chat" />
      <Tabs.Screen name="library" />
      <Tabs.Screen name="history" />
      <Tabs.Screen name="account" />
      <Tabs.Screen name="home" />
      <Tabs.Screen name="academic" />
    </Tabs>
    {drawer ? <ChatDrawer close={() => setDrawer(false)} newChat={newChat} /> : null}
  </View>;
}

const local = StyleSheet.create({
  shell: { flex: 1 },
  header: { minHeight: appHeaderHeight, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center',
    paddingHorizontal: 12, borderBottomWidth: StyleSheet.hairlineWidth },
  spacer: { width: 44 },
});
