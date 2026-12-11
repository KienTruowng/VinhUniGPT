import * as SecureStore from 'expo-secure-store';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useColorScheme } from 'react-native';

const light = {
  background: '#F7F8FC', surface: '#FFFFFF', elevated: '#EAF0FC', ink: '#142134',
  quiet: '#43536A', border: '#D7E0EE', accent: '#194FBB', onAccent: '#FFFFFF',
  danger: '#9E243D', success: '#12644F',
};
const dark = {
  background: '#101622', surface: '#192334', elevated: '#253450', ink: '#F0F5FF',
  quiet: '#B5C6E1', border: '#364764', accent: '#A4C4FF', onAccent: '#102B62',
  danger: '#FF9FB0', success: '#7DE5BF',
};
export type Theme = typeof light;
type ManualAppearance = 'light' | 'dark';
export type Appearance = 'system' | ManualAppearance;
type Settings = { preference: Appearance; manual?: ManualAppearance };
const appearanceKey = 'vinhunigpt.device-appearance.v1';
const defaultSettings: Settings = { preference: 'system' };
const Context = createContext({
  colors: light, dark: false, ready: false, preference: 'system' as Appearance,
  manual: 'light' as ManualAppearance, setPreference: (_: Appearance) => {},
});

function isManual(value: unknown): value is ManualAppearance {
  return value === 'light' || value === 'dark';
}

function readSettings(stored: string | null): Settings {
  if (isManual(stored)) return { preference: stored, manual: stored };
  if (!stored || stored === 'system') return defaultSettings;
  const data: Settings | null = JSON.parse(stored);
  if (isManual(data?.preference)) return { preference: data.preference, manual: data.preference };
  if (data?.preference === 'system' && isManual(data.manual)) return { preference: 'system', manual: data.manual };
  return defaultSettings;
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [{ preference, manual }, applySettings] = useState(defaultSettings);
  const [ready, setReady] = useState(false);
  const changed = useRef(false);
  const writes = useRef(Promise.resolve());
  useEffect(() => {
    let active = true;
    void SecureStore.getItemAsync(appearanceKey).then(value => {
      if (active && !changed.current) applySettings(readSettings(value));
    }).catch(() => undefined).finally(() => { if (active) setReady(true); });
    return () => { active = false; };
  }, []);
  const setPreference = useCallback((value: Appearance) => {
    changed.current = true;
    const next = { preference: value, manual: value === 'system' ? manual : value };
    applySettings(next);
    writes.current = writes.current.then(() =>
      SecureStore.setItemAsync(appearanceKey, JSON.stringify(next))).catch(() => undefined);
  }, [manual]);
  const system = useColorScheme();
  const isDark = (preference === 'system' ? system : preference) === 'dark';
  const manualAppearance = manual ?? (system === 'dark' ? 'dark' : 'light');
  const value = useMemo(() => ({ colors: isDark ? dark : light, dark: isDark, preference,
    manual: manualAppearance, ready, setPreference }), [isDark, preference, manualAppearance, ready, setPreference]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export const useTheme = () => useContext(Context);
