import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';

export type SpeechLanguage = 'vi-VN' | 'en-US';
type SpeechSettings = { language: SpeechLanguage; rate: number };

const key = 'vinhunigpt:device-speech';
const changeEvent = 'vinhunigpt:device-speech-change';
let pendingStorage = '';
let activeSpeech: (() => void) | undefined;
const vietnameseMarkers = new Set([
  'là',
  'của',
  'được',
  'trong',
  'và',
  'cho',
  'tại',
  'không',
  'với',
  'tôi',
  'những',
  'người',
  'theo',
  'các',
  'đã',
  'có',
  'này',
  'nhất',
]);
const englishMarkers = new Set([
  'the',
  'and',
  'is',
  'are',
  'was',
  'were',
  'with',
  'for',
  'from',
  'this',
  'that',
  'his',
  'her',
  'of',
  'has',
  'have',
  'you',
  'it',
  'be',
]);

/** Read one answer with one matching voice, using the preference for ambiguous text. */
export function readingLanguage(
  text: string,
  preferred: SpeechLanguage,
): SpeechLanguage {
  const words =
    text
      .normalize('NFC')
      .toLowerCase()
      .match(/\p{L}+/gu) ?? [];
  const vietnamese = words.filter(
    (word) => vietnameseMarkers.has(word) || /[ăđơư\u1ea0-\u1ef9]/u.test(word),
  ).length;
  const english = words.filter((word) => englishMarkers.has(word)).length;
  if (vietnamese >= 2 && vietnamese > english) return 'vi-VN';
  if (english >= 3 && english > vietnamese) return 'en-US';
  return preferred;
}

function snapshot() {
  try {
    return window.localStorage.getItem(key) ?? '';
  } catch {
    return pendingStorage;
  }
}

function subscribe(callback: () => void) {
  function onStorage(event: StorageEvent) {
    if (event.key === key || event.key === null) callback();
  }
  window.addEventListener('storage', onStorage);
  window.addEventListener(changeEvent, callback);
  return () => {
    window.removeEventListener('storage', onStorage);
    window.removeEventListener(changeEvent, callback);
  };
}

export function useSpeechSettings() {
  const raw = useSyncExternalStore(subscribe, snapshot);
  const defaults: SpeechSettings = { language: 'vi-VN', rate: 1 };
  let preferences = defaults;
  try {
    if (raw) {
      const stored: Partial<SpeechSettings> | null = JSON.parse(raw);
      const rate = stored?.rate;
      preferences = {
        language: stored?.language === 'en-US' ? 'en-US' : 'vi-VN',
        rate: typeof rate === 'number' && rate >= 0.5 && rate <= 1.5 ? rate : 1,
      };
    }
  } catch {
    // An outdated browser entry can be replaced by the next choice.
  }
  function setPreferences(changes: Partial<SpeechSettings>) {
    pendingStorage = JSON.stringify({ ...preferences, ...changes });
    try {
      window.localStorage.setItem(key, pendingStorage);
    } catch {
      // Keep the active tab usable when the browser prevents persistence.
    }
    window.dispatchEvent(new Event(changeEvent));
  }
  return { ...preferences, setPreferences };
}

export function chooseLocalVoice(
  voices: SpeechSynthesisVoice[],
  language: string,
) {
  const tag = language.toLowerCase();
  const prefix = tag.split('-')[0];
  return (
    voices.find(
      (voice) =>
        voice.localService === true && voice.lang.toLowerCase() === tag,
    ) ??
    voices.find(
      (voice) =>
        voice.localService === true &&
        voice.lang.toLowerCase().split('-')[0] === prefix,
    )
  );
}

export function useLocalSpeech(language: SpeechLanguage, rate: number) {
  const synth = window.speechSynthesis;
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [speech, setSpeech] = useState<'off' | 'reading' | 'paused'>('off');
  const [failed, setFailed] = useState(false);
  const cancelOwned = useRef<(() => void) | undefined>(undefined);
  const voice = chooseLocalVoice(voices, language);
  const supported =
    Boolean(synth) && typeof SpeechSynthesisUtterance !== 'undefined';
  const stop = useCallback(() => cancelOwned.current?.(), []);

  useEffect(() => {
    if (!synth) return;
    const sync = () => setVoices(synth.getVoices());
    sync();
    synth.addEventListener('voiceschanged', sync);
    return () => synth.removeEventListener('voiceschanged', sync);
  }, [synth]);

  useEffect(() => stop, [language, rate, stop]);

  function read(text: string) {
    if (cancelOwned.current) {
      stop();
      return;
    }
    if (!supported || !voice) return;
    activeSpeech?.();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.voice = voice;
    utterance.lang = voice.lang;
    utterance.rate = rate;
    const end = () => {
      if (cancelOwned.current !== cancel) return;
      cancelOwned.current = undefined;
      if (activeSpeech === cancel) activeSpeech = undefined;
      setSpeech('off');
    };
    const fail = () => {
      if (cancelOwned.current === cancel) setFailed(true);
      end();
    };
    const cancel = () => {
      end();
      synth.cancel();
    };
    cancelOwned.current = activeSpeech = cancel;
    utterance.onend = end;
    utterance.onerror = fail;
    setFailed(false);
    setSpeech('reading');
    try {
      synth.speak(utterance);
    } catch {
      fail();
    }
  }

  function togglePause() {
    if (speech === 'off') return;
    if (speech === 'paused') synth.resume();
    else synth.pause();
    setSpeech(speech === 'paused' ? 'reading' : 'paused');
  }

  return { voice, supported, read, stop, speech, togglePause, failed };
}
