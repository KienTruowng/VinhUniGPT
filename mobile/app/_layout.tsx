import { Stack } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { File, Paths } from 'expo-file-system';
import { useEffect } from 'react';
import { View } from 'react-native';
import { SessionProvider, useInterfaceText, useSession } from '../src/auth/session';
import { DeviceSpeechProvider } from '../src/features/chat/deviceSpeech';
import { WorkspaceProvider } from '../src/state/workspace';
import { ThemeProvider, useTheme } from '../src/ui/theme';
import { Screen, State, styles } from '../src/ui/primitives';

void SplashScreen.preventAutoHideAsync().catch(() => undefined);

function Routes() {
  const { colors, dark, ready } = useTheme();
  const { profile, pending, epoch } = useSession();
  const t = useInterfaceText();
  if (!ready) return null;
  return <View style={[styles.flex, { backgroundColor: colors.background }]}
    onLayout={() => { void SplashScreen.hideAsync().catch(() => undefined); }}>
    <StatusBar style={dark ? 'light' : 'dark'} />
    {pending ? <Screen><State busy /></Screen> : <WorkspaceProvider key={epoch}>
    <Stack screenOptions={{ headerStyle: { backgroundColor: colors.surface }, headerTintColor: colors.ink,
      contentStyle: { backgroundColor: colors.background } }}>
      <Stack.Protected guard={!profile}>
        <Stack.Screen name="sign-in" options={{ headerShown: false }} />
      </Stack.Protected>
      <Stack.Protected guard={!!profile}>
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen name="document" options={{ title: t('Tài liệu', 'Document'), headerBackButtonDisplayMode: 'minimal' }} />
        <Stack.Screen name="upload" options={{ title: t('Thêm tài liệu', 'Add document'), headerBackButtonDisplayMode: 'minimal' }} />
        <Stack.Screen name="proposals" options={{ title: t('Đề nghị công bố', 'Publication requests'), headerBackButtonDisplayMode: 'minimal' }} />
        <Stack.Screen name="notifications" options={{ title: t('Thông báo', 'Notifications'), headerBackButtonDisplayMode: 'minimal' }} />
      </Stack.Protected>
      <Stack.Protected guard={profile?.university_role === 'admin'}>
        <Stack.Screen name="admin" options={{ title: t('Quản trị', 'Administration'), headerBackButtonDisplayMode: 'minimal' }} />
      </Stack.Protected>
    </Stack>
    </WorkspaceProvider>}
  </View>;
}

export default function RootLayout() {
  useEffect(() => {
    // Remove only app-owned temporary previews left by a forced exit.
    try {
      for (const entry of Paths.cache.list()) {
        if (entry instanceof File && /^(?:vinh-original-[a-f0-9-]{36}\.(?:pdf|docx)|VinhUniGPT-[a-f0-9-]{36}\.txt)$/i.test(entry.name)) {
          entry.delete();
        }
      }
    } catch { /* The cache can be empty or unavailable during startup. */ }
  }, []);
  return <ThemeProvider><DeviceSpeechProvider><SessionProvider><Routes /></SessionProvider></DeviceSpeechProvider></ThemeProvider>;
}
