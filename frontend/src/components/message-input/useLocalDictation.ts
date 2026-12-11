import { useEffect, useRef, useState } from 'react';

import type { RecordingState } from './MicButton';

type LanguageOptions = {
  langs: readonly string[];
  processLocally: true;
  quality: 'dictation';
};
type Recognition = {
  processLocally: boolean;
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult:
    | ((event: {
        results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }>;
      }) => void)
    | null;
  onend: (() => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
};
type RecognitionClass = {
  new (): Recognition;
  available?: (options: LanguageOptions) => Promise<string>;
  install?: (
    options: Omit<LanguageOptions, 'processLocally'>,
  ) => Promise<boolean>;
};

function onDeviceRecognition() {
  const browser = window as Window & {
    SpeechRecognition?: RecognitionClass;
    webkitSpeechRecognition?: RecognitionClass;
  };
  return [browser.SpeechRecognition, browser.webkitSpeechRecognition].find(
    (candidate) =>
      candidate?.available && 'processLocally' in candidate.prototype,
  );
}

export function useLocalDictation({
  enabled,
  language,
  draftKey,
  onText,
  onUnavailable,
}: {
  enabled: boolean;
  language: string;
  draftKey?: string;
  onText: (transcript: string) => void;
  onUnavailable?: () => void;
}) {
  const attempt = useRef<AbortController | null>(null);
  const active = useRef<Recognition | null>(null);
  const onTextRef = useRef(onText);
  const [state, setState] = useState<RecordingState>('idle');
  const [error, setError] = useState<string>();
  const [canInstall, setCanInstall] = useState(false);
  onTextRef.current = onText;

  useEffect(() => {
    setState('idle');
    setError(undefined);
    setCanInstall(false);
    return () => {
      attempt.current?.abort();
      attempt.current = null;
      const session = active.current;
      active.current = null;
      session?.abort();
    };
  }, [draftKey, enabled, language]);

  async function start(install = false) {
    if (!enabled || attempt.current) return;
    if (active.current) {
      setState('transcribing');
      active.current.stop();
      return;
    }
    setError(undefined);
    setCanInstall(false);
    const Recognition = onDeviceRecognition();
    if (!window.isSecureContext || !Recognition?.available) {
      if (window.isSecureContext && !install && onUnavailable) {
        onUnavailable();
        return;
      }
      setError('conversation.voice.localUnavailable');
      return;
    }
    const controller = new AbortController();
    attempt.current = controller;
    setState('transcribing');
    const options = { langs: [language], quality: 'dictation' } as const;
    try {
      if (install) {
        const installed = await Recognition.install?.(options);
        if (!installed) throw new Error('language_pack_unavailable');
      }
      const status = await Recognition.available({
        ...options,
        processLocally: true,
      });
      if (controller.signal.aborted) return;
      if (status !== 'available') {
        setCanInstall(
          status === 'downloadable' && Boolean(Recognition.install),
        );
        if (!install && onUnavailable) {
          setState('idle');
          onUnavailable();
          return;
        }
        setState('error');
        setError('conversation.voice.localUnavailable');
        return;
      }
      if (install) {
        setState('idle');
        return;
      }
      const session = new Recognition();
      session.processLocally = true;
      if (session.processLocally !== true)
        throw new Error('local_only_unavailable');
      session.lang = language;
      session.continuous = true;
      session.interimResults = false;
      let transcript = '';
      session.onresult = ({ results }) => {
        if (active.current !== session) return;
        transcript = Array.from(results)
          .filter((result) => result.isFinal)
          .map((result) => result[0].transcript.trim())
          .filter(Boolean)
          .join(' ');
      };
      session.onerror = ({ error }) => {
        if (active.current !== session) return;
        active.current = null;
        setState('error');
        setError(
          error === 'not-allowed' || error === 'service-not-allowed'
            ? 'conversation.voice.micBlocked'
            : error === 'audio-capture'
              ? 'conversation.voice.micNotFound'
              : 'conversation.voice.transcribeFailed',
        );
      };
      session.onend = () => {
        if (active.current !== session) return;
        active.current = null;
        setState('idle');
        if (transcript) onTextRef.current(transcript);
      };
      active.current = session;
      session.start();
      setState('recording');
    } catch {
      if (!controller.signal.aborted) {
        active.current = null;
        setState('error');
        setError('conversation.voice.localUnavailable');
      }
    } finally {
      if (attempt.current === controller) attempt.current = null;
    }
  }

  return { state, error, canInstall, start };
}
