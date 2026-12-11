import type { ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { TabIcon, type IconName } from './tabIcon';
import { useTheme } from './theme';

export function SettingsGroup({ title, icon, children }: { title: string; icon: IconName; children: ReactNode }) {
  const { colors } = useTheme();
  return <View style={local.section}>
    <View style={local.heading}>
      <View style={[local.iconChip, { backgroundColor: colors.elevated }]}>
        <TabIcon name={icon} color={colors.accent} />
      </View>
      <Text accessibilityRole="header" style={[local.title, { color: colors.ink }]}>{title}</Text>
    </View>
    <View style={[local.group, { backgroundColor: colors.surface, borderColor: colors.border }]}>
      {children}
    </View>
  </View>;
}

export function SettingsRow({ icon, title, subtitle, value, onPress, danger, divided, disabled, selected, children }: {
  icon: IconName; title: string; subtitle?: string; value?: string; onPress?: () => void; danger?: boolean;
  divided?: boolean; disabled?: boolean; selected?: boolean; children?: ReactNode;
}) {
  const { colors } = useTheme();
  const rowStyle = [local.row, divided && { borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.border }];
  const content = <>
    <TabIcon name={icon} color={danger ? colors.danger : colors.quiet} />
    <View style={local.value}>
      <Text style={[local.label, { color: danger ? colors.danger : colors.ink }]}>{title}</Text>
      {subtitle ? <Text style={[local.detail, { color: colors.quiet }]}>{subtitle}</Text> : null}
    </View>
    {value ? <Text style={[local.trailing, { color: colors.quiet }]}>{value}</Text> : null}
    {children}
    {onPress && !danger && selected === undefined ? <TabIcon name="chevron" color={colors.quiet} /> : null}
    {selected ? <TabIcon name="check" color={colors.accent} /> : null}
  </>;
  return onPress
    ? <Pressable accessibilityRole={selected === undefined ? 'button' : 'radio'}
      accessibilityState={{ disabled, selected }} disabled={disabled} onPress={onPress}
      style={({ pressed }) => [...rowStyle, { backgroundColor: pressed ? colors.elevated : 'transparent',
        opacity: disabled ? 0.55 : 1 }]}>{content}</Pressable>
    : <View style={rowStyle}>{content}</View>;
}

const local = StyleSheet.create({
  section: { gap: 8 },
  heading: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 5 },
  title: { flex: 1, fontSize: 17, fontWeight: '700' },
  iconChip: { width: 30, height: 30, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  group: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 18, overflow: 'hidden' },
  row: { flexDirection: 'row', gap: 10, alignItems: 'center', paddingHorizontal: 13, paddingVertical: 10, minHeight: 48 },
  value: { flex: 1, minWidth: 0 },
  label: { fontSize: 16, lineHeight: 22 },
  detail: { fontSize: 13, lineHeight: 19 },
  trailing: { maxWidth: '40%', textAlign: 'right', fontSize: 13, lineHeight: 19 },
});
