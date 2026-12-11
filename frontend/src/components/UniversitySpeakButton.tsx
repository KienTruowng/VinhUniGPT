import { AudioLines, Pause, Play, Square, Volume2 } from 'lucide-react';
import { useEffect, useEffectEvent } from 'react';
import { useTranslation } from 'react-i18next';

import {
  readingLanguage,
  useLocalSpeech,
  useSpeechSettings,
} from '../hooks/useLocalSpeech';
import { VoiceSettingsFields } from '../settings/VoiceSettings';
import { IconButton } from './ui/icon-button';
import { Popover, PopoverContent, PopoverTrigger } from './ui/popover';

export default function UniversitySpeakButton({
  text,
  autoRead = false,
}: {
  text: string;
  autoRead?: boolean;
}) {
  const { t } = useTranslation();
  const { language, rate } = useSpeechSettings();
  const { supported, voice, speech, read, stop, togglePause } = useLocalSpeech(
    readingLanguage(text, language),
    rate,
  );
  const speaking = speech !== 'off';
  const playNewReply = useEffectEvent(() => {
    if (!speaking) read(text.replace(/\[\d+\]/g, ''));
  });
  const canRead = Boolean(voice);

  useEffect(() => stop, [text, stop]);
  useEffect(() => {
    if (!autoRead || !canRead) return;
    const frame = requestAnimationFrame(() => playNewReply());
    return () => {
      cancelAnimationFrame(frame);
      stop();
    };
  }, [autoRead, canRead, stop]);

  if (!supported) return null;
  return (
    <>
      {voice && (
        <IconButton
          label={t(
            speaking ? 'conversation.stopSpeaking' : 'conversation.speak',
          )}
          icon={speaking ? Square : Volume2}
          variant={speaking ? 'secondary' : 'ghost-muted'}
          size="icon-sm"
          shape="pill"
          onClick={() => read(text.replace(/\[\d+\]/g, ''))}
        />
      )}
      {speaking && (
        <IconButton
          label={t(
            speech === 'paused'
              ? 'conversation.voice.resumeReading'
              : 'conversation.voice.pauseReading',
          )}
          icon={speech === 'paused' ? Play : Pause}
          variant="ghost-muted"
          size="icon-sm"
          shape="pill"
          onClick={togglePause}
        />
      )}
      <Popover>
        <PopoverTrigger asChild>
          <IconButton
            label={t('conversation.voice.readingOptions')}
            icon={AudioLines}
            variant="ghost-muted"
            size="icon-sm"
            shape="pill"
          />
        </PopoverTrigger>
        <PopoverContent align="start">
          <VoiceSettingsFields />
        </PopoverContent>
      </Popover>
    </>
  );
}
