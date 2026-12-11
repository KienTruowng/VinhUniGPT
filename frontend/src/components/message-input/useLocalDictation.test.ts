import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { useLocalDictation } from './useLocalDictation';

let root: Root | undefined;

function renderDictation(onText: (text: string) => void) {
  const result = { current: {} as ReturnType<typeof useLocalDictation> };
  function Harness() {
    result.current = useLocalDictation({
      enabled: true,
      language: 'vi-VN',
      onText,
    });
    return null;
  }
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  root = createRoot(document.createElement('div'));
  act(() => root?.render(createElement(Harness)));
  return result;
}

afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  vi.unstubAllGlobals();
});

describe('campus dictation', () => {
  it('does not activate the microphone when the local language pack is unavailable', async () => {
    const start = vi.fn();
    class SpeechRecognition {
      static available = vi.fn().mockResolvedValue('unavailable');
      get processLocally() {
        return false;
      }
      start = start;
    }
    vi.stubGlobal('isSecureContext', true);
    vi.stubGlobal('SpeechRecognition', SpeechRecognition);
    const onText = vi.fn();
    const result = renderDictation(onText);
    await act(() => result.current.start());
    expect(SpeechRecognition.available).toHaveBeenCalledWith({
      langs: ['vi-VN'],
      processLocally: true,
      quality: 'dictation',
    });
    expect(result.current.error).toBe('conversation.voice.localUnavailable');
    expect(start).not.toHaveBeenCalled();
    expect(onText).not.toHaveBeenCalled();
  });

  it('requires local processing and only updates the draft when dictation ends', async () => {
    const sessions: SpeechRecognition[] = [];
    class SpeechRecognition {
      static available = vi.fn().mockResolvedValue('available');
      local = false;
      get processLocally() {
        return this.local;
      }
      set processLocally(value: boolean) {
        this.local = value;
      }
      onresult?: (event: {
        results: { isFinal: boolean; 0: { transcript: string } }[];
      }) => void;
      onend?: () => void;
      start() {
        sessions.push(this);
      }
      abort() {}
    }
    vi.stubGlobal('isSecureContext', true);
    vi.stubGlobal('SpeechRecognition', SpeechRecognition);
    const onText = vi.fn();
    const result = renderDictation(onText);
    await act(() => result.current.start());
    const session = sessions[0];
    expect(session?.processLocally).toBe(true);
    act(() =>
      session?.onresult?.({
        results: [{ isFinal: true, 0: { transcript: 'Quy chế đào tạo' } }],
      }),
    );
    expect(onText).not.toHaveBeenCalled();
    act(() => session?.onend?.());
    expect(onText).toHaveBeenCalledWith('Quy chế đào tạo');
  });
});
