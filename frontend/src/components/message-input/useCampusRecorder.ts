import { useEffect, useRef, useState } from 'react';

import apiClient from '@/api/client';

import type { RecordingState } from './MicButton';

const formats = [
  'audio/webm;codecs=opus',
  'audio/mp4',
  'audio/ogg;codecs=opus',
];
const maxDurationMs = 28_000;
type Capture = {
  controller: AbortController;
  recorder?: MediaRecorder;
  stream?: MediaStream;
  timer?: ReturnType<typeof setTimeout>;
};

export function useCampusRecorder({
  token,
  language,
  draftKey,
  enabled,
  onText,
}: {
  token: string | null;
  language: string;
  draftKey?: string;
  enabled: boolean;
  onText: (text: string) => void;
}) {
  const capture = useRef<Capture | null>(null);
  const onTextRef = useRef(onText);
  onTextRef.current = onText;
  const [state, setState] = useState<RecordingState>('idle');
  const [error, setError] = useState<string>();

  function release() {
    const current = capture.current;
    capture.current = null;
    if (!current) return;
    current.controller.abort();
    clearTimeout(current.timer);
    if (current.recorder?.state === 'recording') current.recorder.stop();
    current.stream?.getTracks().forEach((track) => track.stop());
  }

  useEffect(() => {
    setState('idle');
    setError(undefined);
    return release;
  }, [draftKey, enabled, language, token]);

  function cancel() {
    release();
    setState('idle');
    setError(undefined);
  }

  async function start() {
    if (!enabled || capture.current) return;
    setError(undefined);
    const mimeType =
      typeof MediaRecorder !== 'undefined'
        ? formats.find((type) => MediaRecorder.isTypeSupported(type))
        : undefined;
    if (
      !window.isSecureContext ||
      !mimeType ||
      !navigator.mediaDevices?.getUserMedia
    ) {
      setError('conversation.voice.localUnavailable');
      return;
    }
    const controller = new AbortController();
    const current: Capture = { controller };
    capture.current = current;
    setState('transcribing');
    const fail = (key: string) => {
      if (capture.current !== current) return;
      release();
      setState('error');
      setError(key);
    };
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (controller.signal.aborted) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      current.stream = stream;
      const recorder = new MediaRecorder(stream, {
        mimeType,
        audioBitsPerSecond: 32_000,
      });
      current.recorder = recorder;
      const pieces: Blob[] = [];
      recorder.ondataavailable = ({ data }) => {
        if (data.size) pieces.push(data);
      };
      recorder.onerror = () => fail('conversation.voice.transcribeFailed');
      recorder.onstop = async () => {
        clearTimeout(current.timer);
        stream.getTracks().forEach((track) => track.stop());
        if (controller.signal.aborted) return;
        setState('transcribing');
        const recording = new Blob(pieces, {
          type: recorder.mimeType || mimeType,
        });
        const lang = language.toLowerCase().startsWith('vi') ? 'vi' : 'en';
        try {
          const reply = await apiClient.postBlob(
            '/api/vinhgpt/speech/transcribe?language=' + lang,
            recording,
            token,
            AbortSignal.any([controller.signal, AbortSignal.timeout(32_000)]),
          );
          if (!reply.ok) throw new Error('transcription_failed');
          const data = await reply.json();
          if (capture.current !== current) return;
          const transcript =
            typeof data.text === 'string' ? data.text.trim() : '';
          if (transcript) onTextRef.current(transcript);
          cancel();
        } catch {
          fail('conversation.voice.transcribeFailed');
        }
      };
      recorder.start();
      current.timer = setTimeout(() => {
        if (recorder.state === 'recording') recorder.stop();
      }, maxDurationMs);
      setState('recording');
    } catch (cause) {
      const name = cause instanceof DOMException ? cause.name : '';
      fail(
        name === 'NotAllowedError' || name === 'SecurityError'
          ? 'conversation.voice.micDenied'
          : name === 'NotFoundError'
            ? 'conversation.voice.micNotFound'
            : 'conversation.voice.micBusy',
      );
    }
  }

  function stop() {
    const recorder = capture.current?.recorder;
    if (recorder?.state === 'recording') recorder.stop();
  }

  return { state, error, start, cancel, stop };
}
