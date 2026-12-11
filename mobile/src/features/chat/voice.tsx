import { requireOptionalNativeModule } from 'expo';
import type { ExpoSpeechRecognitionModule as SpeechModule } from 'expo-speech-recognition';
import { useCallback, useEffect, useRef, useState } from 'react';

const speech = requireOptionalNativeModule<typeof SpeechModule>('ExpoSpeechRecognition');

export function useLocalDictation({ setDraft, report, language, onUnavailable }: {
  setDraft: (value: string) => void; report: (value: string) => void; language: 'vi-VN' | 'en-US';
  onUnavailable?: () => void;
}) {
  const [recording, setRecording] = useState(false);
  const [preparing, setPreparing] = useState(false);
  const active = useRef(false);
  const pending = useRef(false);
  const generation = useRef(0);
  const callbacks = useRef({ setDraft, report });
  useEffect(() => { callbacks.current = { setDraft, report }; }, [setDraft, report]);
  useEffect(() => {
    if (!speech) return;
    const subscriptions = [
      speech.addListener('result', event => {
        const text = event.results[0]?.transcript;
        if (active.current && text) callbacks.current.setDraft(text);
      }),
      speech.addListener('end', () => { active.current = false; setRecording(false); }),
      speech.addListener('error', event => {
        if (active.current) callbacks.current.report(event.error === 'not-allowed'
          ? 'Chưa cấp quyền microphone hoặc nhận diện giọng nói.'
          : 'Nhận diện giọng nói trên thiết bị chưa khả dụng.');
        active.current = false;
        setRecording(false);
      }),
    ];
    return () => {
      generation.current += 1;
      if (active.current) speech.abort();
      active.current = false;
      subscriptions.forEach(item => item.remove());
    };
  }, []);

  const cancel = useCallback(() => {
    generation.current += 1;
    pending.current = false;
    if (active.current) speech?.abort();
    active.current = false;
    setPreparing(false);
    setRecording(false);
  }, []);

  async function toggle() {
    if (!speech) { onUnavailable?.(); return; }
    if (active.current) { speech.stop(); return; }
    if (pending.current) return;
    pending.current = true;
    setPreparing(true);
    const request = ++generation.current;
    try {
      if (!speech.supportsOnDeviceRecognition()) throw new Error();
      const permission = await speech.requestPermissionsAsync();
      if (generation.current !== request) return;
      if (!permission.granted) { report('Chưa cấp quyền microphone hoặc nhận diện giọng nói.'); return; }
      const locales = await speech.getSupportedLocales({ androidRecognitionServicePackage: undefined });
      if (generation.current !== request) return;
      const base = language.toLowerCase().split('-')[0];
      if (!locales.installedLocales.some(locale => locale.toLowerCase().split(/[-_]/)[0] === base)) throw new Error();
      active.current = true;
      setRecording(true);
      speech.start({ lang: language, interimResults: true, requiresOnDeviceRecognition: true });
    } catch {
      if (generation.current === request) {
        active.current = false;
        setRecording(false);
        if (onUnavailable) onUnavailable();
        else report('Thiết bị chưa có nhận diện cho ngôn ngữ đã chọn. Bạn có thể nhập bằng bàn phím.');
      }
    } finally {
      if (generation.current === request) {
        pending.current = false;
        setPreparing(false);
      }
    }
  }
  return { available: !!speech || !!onUnavailable, recording, preparing, toggle, cancel };
}
