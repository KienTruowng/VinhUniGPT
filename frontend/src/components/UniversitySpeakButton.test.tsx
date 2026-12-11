import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { chooseLocalVoice, readingLanguage } from '../hooks/useLocalSpeech';
import { useSpeechSettings } from '../hooks/useLocalSpeech';
import { VoiceSettingsFields } from '../settings/VoiceSettings';
import UniversitySpeakButton from './UniversitySpeakButton';
import { TooltipProvider } from './ui/tooltip';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string) => key,
    i18n: { resolvedLanguage: 'vi' },
  }),
}));

function voice(lang: string, localService: boolean): SpeechSynthesisVoice {
  return { lang, localService, default: false, name: lang, voiceURI: lang };
}

describe('VinhUniGPT on-device speech', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    localStorage.clear();
  });

  it('uses Vietnamese for a Vietnamese answer with foreign names and keeps the preferred voice for short answers', () => {
    const answer =
      'CR7 là biệt danh của Cristiano Ronaldo, cầu thủ đã chơi cho Manchester United và Real Madrid.';
    expect(readingLanguage(answer, 'en-US')).toBe('vi-VN');
    expect(
      readingLanguage(
        'Cristiano Ronaldo is a football player and the captain of Portugal.',
        'vi-VN',
      ),
    ).toBe('en-US');
    expect(readingLanguage('CR7', 'en-US')).toBe('en-US');
  });

  it('uses a matching installed voice and excludes remote voices', () => {
    const remote = voice('vi-VN', false);
    const other = voice('en-US', true);
    const installed = voice('vi-VN', true);
    expect(chooseLocalVoice([remote, other], 'vi')).toBeUndefined();
    expect(chooseLocalVoice([remote, other, installed], 'vi')).toBe(installed);
  });

  it('prefers the exact installed language variant', () => {
    const dialect = voice('en-GB', true);
    const exact = voice('en-US', true);
    expect(chooseLocalVoice([dialect, exact], 'en-US')).toBe(exact);
  });

  it('only reads when the current reply was requested and cancels when voice chat closes', () => {
    const speak = vi.fn();
    const cancel = vi.fn();
    const speech = Object.assign(new EventTarget(), {
      speak,
      cancel,
      getVoices: () => [voice('vi-VN', true), voice('en-US', true)],
    });
    vi.stubGlobal('speechSynthesis', speech);
    vi.stubGlobal(
      'SpeechSynthesisUtterance',
      class {
        constructor(public text: string) {}
      },
    );
    const reply = 'Nội dung trả lời [1].';
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const frame = vi.fn<(callback: FrameRequestCallback) => number>(() => 1);
    vi.stubGlobal('requestAnimationFrame', frame);
    vi.stubGlobal('cancelAnimationFrame', vi.fn());
    const root = createRoot(document.createElement('div'));
    const render = (autoRead = false) =>
      act(() =>
        root.render(
          <TooltipProvider>
            <UniversitySpeakButton text={reply} autoRead={autoRead} />
          </TooltipProvider>,
        ),
      );
    try {
      render();
      expect(speak).not.toHaveBeenCalled();
      render(true);
      act(() => frame.mock.calls.at(-1)?.[0](0));
      expect(speak).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          text: 'Nội dung trả lời .',
          voice: expect.objectContaining({ localService: true }),
        }),
      );
      render();
      expect(cancel).toHaveBeenCalledTimes(1);
    } finally {
      act(() => root.unmount());
    }
  });

  it('shares the saved language and real playback rate between preview and the answer button', async () => {
    const synth = Object.assign(new EventTarget(), {
      speak: vi.fn(),
      cancel: vi.fn(),
      getVoices: () => [
        voice('vi-VN', true),
        voice('en-US', false),
        voice('en-GB', true),
      ],
    });
    vi.stubGlobal('speechSynthesis', synth);
    vi.stubGlobal(
      'SpeechSynthesisUtterance',
      class {
        constructor(public text: string) {}
      },
    );
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    let configure!: ReturnType<typeof useSpeechSettings>['setPreferences'];
    function Harness() {
      configure = useSpeechSettings().setPreferences;
      return (
        <TooltipProvider>
          <VoiceSettingsFields />
          <UniversitySpeakButton text="QA answer" />
        </TooltipProvider>
      );
    }
    const container = document.createElement('div');
    document.body.append(container);
    let root = createRoot(container);
    try {
      await act(async () => root.render(<Harness />));
      await act(async () => configure({ language: 'en-US', rate: 1.25 }));
      await act(async () => root.unmount());
      root = createRoot(container);
      await act(async () => root.render(<Harness />));
      const preview = () =>
        Array.from(container.querySelectorAll('button')).find(
          (button) => button.textContent === 'brand.voice.preview',
        );
      await act(async () => preview()?.click());
      expect(synth.speak).toHaveBeenLastCalledWith(
        expect.objectContaining({
          rate: 1.25,
          lang: 'en-GB',
          text: expect.stringContaining('Hello'),
        }),
      );
      const answer = container.querySelector<HTMLButtonElement>(
        '[aria-label="conversation.speak"]',
      );
      await act(async () => answer?.click());
      expect(synth.cancel).toHaveBeenCalledTimes(1);
      expect(synth.speak).toHaveBeenLastCalledWith(
        expect.objectContaining({
          rate: 1.25,
          lang: 'en-GB',
          text: 'QA answer',
        }),
      );
    } finally {
      await act(async () => root.unmount());
      container.remove();
    }
  });
});
