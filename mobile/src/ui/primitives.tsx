import type { ReactNode } from 'react';
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput,
  type TextInputProps, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useInterfaceText } from '../auth/session';
import { TabIcon, type IconName } from './tabIcon';
import { useTheme } from './theme';

export const appHeaderHeight = 52;

export function Screen({ children, refresh, refreshing = false, underHeader = false }: {
  children: ReactNode; refresh?: () => void; refreshing?: boolean; underHeader?: boolean;
}) {
  const { colors } = useTheme();
  return <SafeAreaView edges={underHeader ? ['left', 'right', 'bottom'] : ['top', 'left', 'right']} style={[styles.flex, { backgroundColor: colors.background }]}>
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}
      refreshControl={refresh ? <RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={colors.accent} /> : undefined}>
      {children}
    </ScrollView>
  </SafeAreaView>;
}

export function IconButton({ icon, title, onPress, disabled, primary, selected }: {
  icon: IconName; title: string; onPress: () => void; disabled?: boolean; primary?: boolean; selected?: boolean;
}) {
  const { colors } = useTheme();
  return <Pressable accessibilityRole="button" accessibilityLabel={title} accessibilityState={{ disabled, selected }}
    onPress={onPress} disabled={disabled} style={({ pressed }) => [styles.iconButton, {
      backgroundColor: primary ? colors.accent : selected || pressed ? colors.elevated : 'transparent',
      opacity: disabled ? 0.4 : 1,
    }]}>
    <TabIcon name={icon} color={primary ? colors.onAccent : colors.ink} />
  </Pressable>;
}

export function Heading({ children, subtitle }: { children: ReactNode; subtitle?: string }) {
  return <View style={styles.heading}>
    <Label role="header" large>{children}</Label>
    {subtitle ? <Label quiet>{subtitle}</Label> : null}
  </View>;
}

export function Label({ children, quiet, large, role }: {
  children: ReactNode; quiet?: boolean; large?: boolean; role?: 'header' | 'alert';
}) {
  const { colors } = useTheme();
  return <Text accessibilityRole={role} style={[
    styles.label, large ? styles.large : undefined, { color: quiet ? colors.quiet : colors.ink },
  ]}>{children}</Text>;
}

export function Card({ children }: { children: ReactNode }) {
  const { colors } = useTheme();
  return <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>{children}</View>;
}

export function Button({ title, onPress, disabled, primary = false, selected = false, danger = false }: {
  title: string; onPress: () => void; disabled?: boolean; primary?: boolean; selected?: boolean; danger?: boolean;
}) {
  const { colors } = useTheme();
  return <Pressable accessibilityRole="button" accessibilityState={{ disabled, selected }}
    disabled={disabled} onPress={onPress} style={({ pressed }) => [
      styles.button, { borderColor: selected ? colors.accent : colors.border,
        backgroundColor: primary ? colors.accent : selected ? colors.elevated : colors.surface,
        opacity: disabled ? 0.45 : pressed ? 0.72 : 1 },
    ]}>
    <Text style={[styles.buttonText, { color: primary ? colors.onAccent : danger ? colors.danger : colors.ink }]}>{title}</Text>
  </Pressable>;
}

export function Field({ label, ...props }: TextInputProps & { label: string }) {
  const { colors } = useTheme();
  return <View style={styles.field}>
    <Label quiet>{label}</Label>
    <TextInput {...props} accessibilityLabel={label} placeholderTextColor={colors.quiet}
      style={[styles.input, { color: colors.ink, borderColor: colors.border, backgroundColor: colors.surface }, props.style]} />
  </View>;
}

export function State({ busy, error, empty, retry }: { busy?: boolean; error?: string; empty?: string; retry?: () => void }) {
  const { colors } = useTheme();
  const t = useInterfaceText();
  if (!busy && !error && !empty) return null;
  return <Card>
    {busy ? <><ActivityIndicator accessibilityLabel={t('Đang tải', 'Loading')} color={colors.accent} />
      {[92, 66].map(size => <View key={size} style={[styles.skeleton, { width: `${size}%`, backgroundColor: colors.elevated }]} />)}</> : null}
    {error ? <Text accessibilityRole="alert" style={[styles.label, { color: colors.danger }]}>{error}</Text> : null}
    {empty && !busy && !error ? <Label quiet>{empty}</Label> : null}
    {error && retry ? <Button title={t('Thử lại', 'Retry')} onPress={retry} /> : null}
  </Card>;
}

export const styles = StyleSheet.create({
  flex: { flex: 1 },
  content: { paddingHorizontal: 18, paddingTop: 12, paddingBottom: 28, gap: 14 },
  heading: { gap: 4, marginVertical: 4 },
  label: { fontSize: 16, lineHeight: 23 },
  large: { fontSize: 30, lineHeight: 38, fontWeight: '700' },
  card: { gap: 10, borderWidth: StyleSheet.hairlineWidth, borderRadius: 18, padding: 14 },
  button: { minHeight: 44, paddingVertical: 9, paddingHorizontal: 12, justifyContent: 'center',
    borderWidth: StyleSheet.hairlineWidth, borderRadius: 12, alignSelf: 'flex-start' },
  buttonText: { fontSize: 15, fontWeight: '600', lineHeight: 21 },
  iconButton: { minHeight: 44, minWidth: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  field: { gap: 4 },
  input: { fontSize: 16, minHeight: 46, paddingHorizontal: 12, paddingVertical: 10, borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' },
  skeleton: { height: 12, borderRadius: 5 },
});
