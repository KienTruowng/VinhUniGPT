import { useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { AccessibilityInfo, Animated, Modal, PanResponder, Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { Conversation } from '../../api/types';
import { useInterfaceText, useSession } from '../../auth/session';
import { useResource } from '../../hooks/useResource';
import { useWorkspace } from '../../state/workspace';
import { IconButton, State } from '../../ui/primitives';
import { TabIcon, type IconName } from '../../ui/tabIcon';
import { useTheme } from '../../ui/theme';

export function ProfileAvatar({ name, large = false }: { name?: string; large?: boolean }) {
  const { colors } = useTheme();
  const initials = name?.trim().split(/\s+/).slice(0, 2).map(part => Array.from(part)[0]).join('').toLocaleUpperCase('vi') || 'VU';
  return <View style={[local.avatar, large && local.avatarLarge, { backgroundColor: colors.elevated }]}>
    <Text style={{ fontSize: large ? 27 : 15, fontWeight: '700', color: colors.ink }}>{initials}</Text>
  </View>;
}

export function DrawerRow({ icon, label, onPress, active }: {
  icon?: IconName; label: string; onPress: () => void; active?: boolean;
}) {
  const { colors } = useTheme();
  return <Pressable accessibilityRole="button" accessibilityState={{ selected: active }} onPress={onPress}
    style={({ pressed }) => [local.row, { backgroundColor: active || pressed ? colors.elevated : 'transparent' }]}>
    {icon ? <TabIcon name={icon} color={colors.accent} /> : null}
    <Text numberOfLines={1} style={[local.rowText, { color: colors.ink }]}>{label}</Text>
  </Pressable>;
}

export function ChatDrawer({ close, newChat }: { close: () => void; newChat: () => void }) {
  const router = useRouter();
  const workspace = useWorkspace();
  const { colors } = useTheme();
  const { profile } = useSession();
  const t = useInterfaceText();
  const recent = useResource<Conversation[]>('/api/get_conversations?limit=8');
  const width = Math.min(useWindowDimensions().width * 0.86, 370);
  const [offset] = useState(() => new Animated.Value(-width));
  const swipe = PanResponder.create({
    onMoveShouldSetPanResponder: (_, gesture) => gesture.dx < -14 && Math.abs(gesture.dy) < -gesture.dx / 2,
    onPanResponderRelease: (_, gesture) => { if (gesture.dx < -45) close(); },
  });
  useEffect(() => {
    let disposed = false;
    void AccessibilityInfo.isReduceMotionEnabled().then(reduced => {
      if (disposed) return;
      if (reduced) offset.setValue(0);
      else Animated.timing(offset, { toValue: 0, duration: 220, useNativeDriver: true }).start();
    }, () => offset.setValue(0));
    return () => { disposed = true; offset.stopAnimation(); };
  }, [offset]);

  return <Modal transparent onRequestClose={close}>
    <View style={local.overlay} accessibilityViewIsModal onAccessibilityEscape={close}>
      <Pressable accessibilityRole="button" accessibilityLabel={t('Đóng điều hướng', 'Close navigation')} onPress={close} style={StyleSheet.absoluteFill} />
      <Animated.View style={[local.panel, { width, backgroundColor: colors.surface, transform: [{ translateX: offset }] }]} {...swipe.panHandlers}>
        <SafeAreaView edges={['top', 'left', 'bottom']} style={local.safe}>
          <View style={local.title}>
            <Text accessibilityRole="header" style={[local.brand, { color: colors.ink }]}>VinhUniGPT</Text>
            <IconButton icon="search" title={t('Tìm hội thoại', 'Find conversations')} onPress={() => { close(); router.navigate('/history'); }} />
            <IconButton icon="close" title={t('Đóng menu', 'Close menu')} onPress={close} />
          </View>
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={local.list}>
            <DrawerRow icon="home" label={t('Tổng quan', 'Overview')} onPress={() => { close(); router.navigate('/home'); }} />
            <DrawerRow icon="library" label={t('Kho tri thức', 'Knowledge Base')} onPress={() => { close(); router.navigate('/library'); }} />
            {profile?.university_role === 'student' ? <DrawerRow icon="file" label={t('Kế hoạch học tập', 'Academic plan')}
              onPress={() => { close(); router.navigate('/academic'); }} /> : null}
            {profile?.university_role === 'staff' || profile?.university_role === 'admin'
              ? <DrawerRow icon="file" label={t('Tài liệu cá nhân', 'Personal documents')}
                onPress={() => { close(); router.navigate({ pathname: '/library', params: { scope: 'personal' } }); }} />
              : null}
            <DrawerRow icon="bell" label={t('Thông báo', 'Notifications')} onPress={() => { close(); router.push('/notifications'); }} />
            {profile?.university_role === 'staff' ? <DrawerRow icon="file" label={t('Đề nghị công bố', 'Publication requests')}
              onPress={() => { close(); router.push('/proposals'); }} /> : null}
            {profile?.university_role === 'admin' ? <DrawerRow icon="shield" label={t('Quản trị', 'Administration')}
              onPress={() => { close(); router.push('/admin'); }} /> : null}
            <View style={[local.section, { borderColor: colors.border }]}>
              <Text accessibilityRole="header" style={[local.caption, { color: colors.quiet }]}>{t('Hội thoại gần đây', 'Recent conversations')}</Text>
              <State busy={recent.busy} error={recent.error} retry={recent.reload} empty={recent.data?.length === 0 ? t('Chưa có hội thoại.', 'No conversations yet.') : undefined} />
              {recent.data?.map(item => <DrawerRow key={item.id} label={item.name || t('Hội thoại', 'Conversation')}
                active={workspace.conversation === item.id}
                onPress={() => { close(); workspace.open(item.id); router.navigate('/chat'); }} />)}
              <DrawerRow icon="history" label={t('Toàn bộ lịch sử', 'Full history')} onPress={() => { close(); router.navigate('/history'); }} />
            </View>
          </ScrollView>
          <View style={[local.footer, { borderColor: colors.border }]}>
            <Pressable accessibilityRole="button" style={({ pressed }) => [local.newChat,
              { backgroundColor: colors.accent, opacity: pressed ? 0.78 : 1 }]} onPress={() => { close(); newChat(); }}>
              <TabIcon name="compose" color={colors.onAccent} />
              <Text style={[local.rowText, { color: colors.onAccent }]}>{t('Chat mới', 'New chat')}</Text>
            </Pressable>
            <Pressable accessibilityRole="button" accessibilityLabel={t('Hồ sơ và cài đặt', 'Profile and settings')} style={local.profile}
              onPress={() => { close(); router.navigate('/account'); }}>
              <ProfileAvatar name={profile?.name} />
              <Text numberOfLines={1} style={[local.rowText, { color: colors.ink }]}>{profile?.name || t('Hồ sơ và cài đặt', 'Profile and settings')}</Text>
              <TabIcon name="chevron" color={colors.quiet} />
            </Pressable>
          </View>
        </SafeAreaView>
      </Animated.View>
    </View>
  </Modal>;
}

const local = StyleSheet.create({
  overlay: { flex: 1, backgroundColor: '#0008' },
  panel: { flex: 1, borderTopRightRadius: 22, borderBottomRightRadius: 22, overflow: 'hidden' },
  safe: { flex: 1 },
  title: { flexDirection: 'row', alignItems: 'center', paddingLeft: 18, paddingRight: 6, minHeight: 56 },
  brand: { flex: 1, fontSize: 21, fontWeight: '700' },
  list: { paddingHorizontal: 12, paddingBottom: 12 },
  row: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 10, borderRadius: 10 },
  rowText: { flex: 1, fontSize: 15, fontWeight: '500' },
  section: { borderTopWidth: StyleSheet.hairlineWidth, marginTop: 12, paddingTop: 12 },
  caption: { paddingHorizontal: 10, paddingBottom: 4, fontSize: 13, fontWeight: '600' },
  footer: { padding: 12, gap: 12, borderTopWidth: StyleSheet.hairlineWidth },
  newChat: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 14, borderRadius: 12 },
  profile: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 12 },
  avatar: { width: 44, height: 44, borderRadius: 22, justifyContent: 'center', alignItems: 'center' },
  avatarLarge: { width: 78, height: 78, borderRadius: 39 },
});
