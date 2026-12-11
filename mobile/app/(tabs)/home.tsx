import { useRouter } from 'expo-router';
import { Image, StyleSheet, View } from 'react-native';
import type { Availability, Conversation } from '../../src/api/types';
import { useInterfaceText, useSession } from '../../src/auth/session';
import { englishRoles, roleNames } from '../../src/features/files/catalog';
import { useResource } from '../../src/hooks/useResource';
import { useWorkspace } from '../../src/state/workspace';
import { Button, Card, Heading, Label, Screen, State, styles } from '../../src/ui/primitives';
import { useTheme } from '../../src/ui/theme';

export default function Home() {
  const router = useRouter();
  const { profile } = useSession();
  const t = useInterfaceText();
  const workspace = useWorkspace();
  const { colors } = useTheme();
  const models = useResource<Availability>('/api/vinhgpt/llm');
  const recent = useResource<Conversation[]>('/api/get_conversations?limit=3');
  return <Screen underHeader refresh={() => { models.reload(); recent.reload(); }}>
    <View style={local.brand}>
      <Image source={require('../../assets/splash.png')} style={local.mark} />
      <Heading subtitle={t('Trường Đại học Vinh', 'Vinh University')}>VinhUniGPT</Heading>
    </View>
    <View style={[local.hero, { backgroundColor: colors.elevated, borderColor: colors.border }]}>
      <Heading>{profile?.name ? `${t('Xin chào', 'Hello')}, ${profile.name}` : t('Hỏi đáp và tra cứu', 'Ask and explore')}</Heading>
      <Label quiet>{profile?.university_role ? t(roleNames[profile.university_role], englishRoles[profile.university_role])
        : t('Tài khoản VinhUniGPT', 'VinhUniGPT account')}</Label>
      <View style={styles.row}>
        <Button title={t('Bắt đầu chat', 'Start a chat')} primary onPress={() => { workspace.startChat(); router.navigate('/chat'); }} />
        <Button title={t('Mở kho tri thức', 'Open knowledge library')} onPress={() => router.navigate('/library')} />
        {profile?.university_role === 'student' && <Button title={t('Kế hoạch học tập', 'Study plan')} onPress={() => router.navigate('/academic')} />}
      </View>
    </View>
    <Card>
      <Label role="header">{t('Mô hình trò chuyện', 'Chat models')}</Label>
      {models.data ? <>
        <Label>{t('Qwen nội bộ', 'Campus Qwen')} · {models.data.qwen.model}</Label>
        <Label quiet>{models.data.gemini.status === 'ready'
          ? t('Gemini khả dụng.', 'Gemini is available.')
          : t('Gemini hiện chưa khả dụng cho phiên này.', 'Gemini is unavailable for this session.')}</Label>
      </> : <State busy={models.busy} error={models.error} retry={models.reload} />}
    </Card>
    <Card>
      <Label role="header">{t('Hội thoại gần đây', 'Recent conversations')}</Label>
      <State busy={recent.busy} error={recent.error} retry={recent.reload} empty={!recent.data?.length ? t('Chưa có hội thoại.', 'No conversations yet.') : undefined} />
      {recent.data?.map(item => <Button key={item.id} title={item.name || t('Hội thoại', 'Conversation')}
        onPress={() => { workspace.open(item.id); router.navigate('/chat'); }} />)}
      <Button title={t('Mở lịch sử', 'Open history')} onPress={() => router.navigate('/history')} />
    </Card>
  </Screen>;
}

const local = StyleSheet.create({ brand: { flexDirection: 'row', alignItems: 'center', gap: 10 }, mark: { width: 46, height: 46 },
  hero: { padding: 17, borderRadius: 21, borderWidth: StyleSheet.hairlineWidth, gap: 9 } });
