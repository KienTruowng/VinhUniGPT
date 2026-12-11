import * as SecureStore from 'expo-secure-store';
import { createContext, type ReactNode, useContext, useEffect, useRef, useState } from 'react';

export type SpeechLanguage = 'vi-VN' | 'en-US';
type Preferences = { autoRead: boolean; language: SpeechLanguage; rate: number };
const defaults: Preferences = { autoRead: false, language: 'vi-VN', rate: 1 };
const key = 'vinhunigpt.device-speech.v1';
const Context = createContext({
  preferences: defaults, ready: false, save: async (_: Partial<Preferences>) => {},
});

export function DeviceSpeechProvider({ children }: { children: ReactNode }) {
  const [preferences, setPreferences] = useState(defaults);
  const current = useRef(defaults);
  const writes = useRef(Promise.resolve());
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let active = true;
    void SecureStore.getItemAsync(key).then(raw => {
      if (!active || !raw) return;
      const stored: Partial<Preferences> = JSON.parse(raw);
      const parsed: Preferences = {
        autoRead: stored.autoRead === true,
        language: stored.language === 'en-US' ? 'en-US' : 'vi-VN',
        rate: typeof stored.rate === 'number' && stored.rate >= 0.5 && stored.rate <= 1.5
          ? Math.round(stored.rate * 20) / 20 : 1,
      };
      current.current = parsed;
      setPreferences(parsed);
    }).catch(() => undefined).finally(() => { if (active) setReady(true); });
    return () => { active = false; };
  }, []);

  async function save(changes: Partial<Preferences>) {
    const next = { ...current.current, ...changes };
    current.current = next;
    setPreferences(next);
    const write = writes.current.catch(() => undefined).then(() => SecureStore.setItemAsync(key, JSON.stringify(next)));
    writes.current = write;
    await write;
  }
  return <Context.Provider value={{ preferences, ready, save }}>{children}</Context.Provider>;
}

export const useDeviceSpeech = () => useContext(Context);
