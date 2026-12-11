import { AudioModule, RecordingPresets, setAudioModeAsync, useAudioRecorder } from 'expo-audio';
import { File } from 'expo-file-system';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import type { ApiClient } from '../../api/client';
import { messageOf } from '../../api/client';

export function useCampusRecorder(api: ApiClient, language: 'vi-VN' | 'en-US', setDraft: (text: string) => void,
  report: (notice: string) => void) {
  const recorder = useAudioRecorder({ ...RecordingPresets.HIGH_QUALITY, numberOfChannels: 1, bitRate: 32000 });
  const active = useRef<AbortController | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const [state, setState] = useState<'idle' | 'preparing' | 'recording' | 'transcribing'>('idle');

  const discard = useCallback(async (stop: boolean) => {
    clearTimeout(timer.current);
    try {
      if (stop && recorder.isRecording) await recorder.stop();
      if (recorder.uri) {
        const file = new File(recorder.uri);
        if (file.exists) file.delete();
      }
    } finally {
      await setAudioModeAsync({ allowsRecording: false });
    }
  }, [recorder]);

  const cancel = useCallback(() => {
    const attempt = active.current;
    if (!attempt) return;
    attempt.abort();
    setState('idle');
    void discard(true).catch(() => undefined).finally(() => {
      if (active.current === attempt) active.current = null;
    });
  }, [discard]);

  useEffect(() => {
    const listener = AppState.addEventListener('change', next => { if (next !== 'active') cancel(); });
    return () => { listener.remove(); cancel(); };
  }, [api, language, cancel]);

  async function stop() {
    const attempt = active.current;
    if (!attempt || attempt.signal.aborted || !recorder.isRecording) return;
    clearTimeout(timer.current);
    setState('transcribing');
    try {
      await recorder.stop();
      if (!recorder.uri || attempt.signal.aborted) return;
      const audio = new File(recorder.uri);
      if (!audio.exists || !audio.size || audio.size > 4 * 1024 * 1024) throw new Error('Bản ghi không hợp lệ.');
      const { text } = await api.transcribe(audio, language === 'vi-VN' ? 'vi' : 'en', attempt.signal);
      if (!attempt.signal.aborted && text.trim()) setDraft(text);
    } catch (error) {
      if (!attempt.signal.aborted) report(messageOf(error));
    } finally {
      await discard(false).catch(() => undefined);
      if (active.current === attempt) { active.current = null; setState('idle'); }
    }
  }

  async function start() {
    if (active.current) return;
    const attempt = new AbortController();
    active.current = attempt;
    setState('preparing');
    try {
      const permission = await AudioModule.requestRecordingPermissionsAsync();
      if (attempt.signal.aborted) return;
      if (!permission.granted) throw new Error('Chưa cấp quyền microphone.');
      await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
      if (attempt.signal.aborted) { await discard(true); return; }
      await recorder.prepareToRecordAsync();
      if (attempt.signal.aborted) { await discard(true); return; }
      recorder.record();
      timer.current = setTimeout(() => void stop(), 28_000);
      setState('recording');
    } catch (error) {
      if (!attempt.signal.aborted) report(messageOf(error));
      await discard(true).catch(() => undefined);
      if (active.current === attempt) { active.current = null; setState('idle'); }
    }
  }

  return { state, start, stop, cancel };
}
