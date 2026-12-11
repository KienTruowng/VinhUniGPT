import { type ReactNode, useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, Easing, Modal, Pressable, StyleSheet, Switch } from 'react-native';
import type { InterfaceLanguage } from '../api/types';
import { useInterfaceText, useSession } from '../auth/session';
import { Button, Heading, Screen, State } from './primitives';
import { SettingsRow } from './settings';
import { TabIcon } from './tabIcon';
import { useTheme } from './theme';

const halfWidth = 38;

export function SettingsPill({ label, rightSelected, disabled, onPress, children }: {
  label: string; rightSelected: boolean; disabled?: boolean; onPress: () => void; children: ReactNode;
}) {
  const { colors } = useTheme();
  const [offset] = useState(() => new Animated.Value(rightSelected ? halfWidth : 0));
  const reduceMotion = useRef(false);

  useEffect(() => {
    let active = true;
    void AccessibilityInfo.isReduceMotionEnabled().then(value => {
      if (active) reduceMotion.current = value;
    }).catch(() => undefined);
    const listener = AccessibilityInfo.addEventListener('reduceMotionChanged', value => { reduceMotion.current = value; });
    return () => { active = false; listener.remove(); };
  }, []);

  useEffect(() => {
    const animation = Animated.timing(offset, {
      toValue: rightSelected ? halfWidth : 0, duration: reduceMotion.current ? 0 : 190,
      easing: Easing.out(Easing.cubic), useNativeDriver: true,
    });
    animation.start();
    return () => animation.stop();
  }, [rightSelected, offset]);

  return <Pressable accessibilityRole="switch" accessibilityLabel={label}
    accessibilityState={{ checked: rightSelected, disabled }} disabled={disabled} onPress={onPress}
    style={[local.toggle, { backgroundColor: colors.background, borderColor: colors.border, opacity: disabled ? 0.55 : 1 }]}>
    <Animated.View pointerEvents="none" style={[local.thumb, {
      backgroundColor: colors.accent, transform: [{ translateX: offset }],
    }]} />
    {children}
  </Pressable>;
}

export function SettingsAppearance() {
  const { colors, manual, preference, setPreference } = useTheme();
  const t = useInterfaceText();
  const system = preference === 'system';
  const manualDark = manual === 'dark';

  return <>
    <SettingsRow icon="appearance" title={t('Chế độ hiển thị', 'Display mode')}>
      <SettingsPill label={t('Chế độ tối', 'Dark mode')} rightSelected={manualDark} disabled={system}
        onPress={() => setPreference(manualDark ? 'light' : 'dark')}>
        <TabIcon name="sun" size={18} color={manualDark ? colors.quiet : colors.onAccent} />
        <TabIcon name="moon" size={18} color={manualDark ? colors.onAccent : colors.quiet} />
      </SettingsPill>
    </SettingsRow>
    <SettingsRow icon="appearance" title={t('Theo hệ thống', 'Follow system')} divided>
      <Switch accessibilityLabel={t('Theo hệ thống', 'Follow system')} accessibilityState={{ checked: system }} value={system}
        trackColor={{ true: colors.accent, false: colors.border }}
        onValueChange={enabled => setPreference(enabled ? 'system' : manual)} />
    </SettingsRow>
  </>;
}

const languageChoices: { language: InterfaceLanguage; name: string }[] = [
  { language: 'vi', name: 'Tiếng Việt' },
  { language: 'en', name: 'English' },
];

export function SettingsInterfaceLanguage() {
  const t = useInterfaceText();
  const { profile, changePresentationPreference } = useSession();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const lock = useRef(false);
  const language = profile?.ui_language === 'en' ? 'en' : 'vi';
  const label = t('Ngôn ngữ giao diện', 'Interface language');
  if (profile?.ui_language === undefined) return null;

  async function save(next: InterfaceLanguage) {
    if (lock.current) return;
    if (profile?.ui_language === next) { setOpen(false); return; }
    lock.current = true;
    setBusy(true);
    setError(false);
    try {
      await changePresentationPreference({ ui_language: next });
      setOpen(false);
    } catch {
      setError(true);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  return <>
    <SettingsRow icon="appearance" title={label} value={language === 'en' ? 'English' : 'Tiếng Việt'}
      onPress={() => { setError(false); setOpen(true); }} divided />
    {open ? <Modal animationType="slide" presentationStyle="formSheet"
      onRequestClose={() => { if (!lock.current) setOpen(false); }}>
      <Screen>
        <Heading>{label}</Heading>
        {languageChoices.map(choice => <SettingsRow key={choice.language} icon="appearance" title={choice.name}
          selected={language === choice.language} disabled={busy} onPress={() => void save(choice.language)} />)}
        <State busy={busy} error={error ? t('Không thể lưu ngôn ngữ giao diện.', 'Could not save the interface language.') : undefined} />
        <Button title={t('Đóng', 'Close')} disabled={busy} onPress={() => setOpen(false)} />
      </Screen>
    </Modal> : null}
  </>;
}

const local = StyleSheet.create({
  toggle: { width: 80, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'space-around',
    flexDirection: 'row', borderWidth: StyleSheet.hairlineWidth },
  thumb: { position: 'absolute', top: 3, bottom: 3, left: 2, width: halfWidth, borderRadius: 19 },
});
