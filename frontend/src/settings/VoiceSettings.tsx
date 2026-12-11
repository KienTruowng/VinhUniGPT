import { Rabbit, Square, Turtle, Volume2 } from 'lucide-react';
import { useId } from 'react';
import { useTranslation } from 'react-i18next';

import { Button } from '../components/ui/button';
import { SectionHeader } from '../components/ui/section-header';
import { SettingRow, SettingRows } from '../components/ui/setting-row';
import { useLocalSpeech, useSpeechSettings } from '../hooks/useLocalSpeech';
import { cn, focusRing } from '../lib/utils';

const sample = {
  'vi-VN':
    'Xin chào. Tôi là VinhUniGPT, trợ lý tri thức của Trường Đại học Vinh.',
  'en-US':
    'Hello. This is a preview of the English reading voice. You can change the reading speed in settings.',
};

export function VoiceSettingsFields() {
  const { t } = useTranslation();
  const { language, rate, setPreferences } = useSpeechSettings();
  const { voice, supported, speech, read, failed } = useLocalSpeech(
    language,
    rate,
  );
  const languageId = useId();
  const rateId = useId();
  const vietnamese = language === 'vi-VN';
  const active = speech !== 'off';

  return (
    <SettingRows>
      <SettingRow label={t('brand.voice.language')} htmlFor={languageId}>
        <button
          id={languageId}
          type="button"
          role="switch"
          aria-checked={vietnamese}
          onClick={() =>
            setPreferences({ language: vietnamese ? 'en-US' : 'vi-VN' })
          }
          className={cn(
            focusRing,
            'border-border bg-muted text-muted-foreground relative inline-flex h-9 w-24 cursor-pointer items-center justify-around rounded-full border text-xs font-semibold outline-none',
          )}
        >
          <span
            aria-hidden
            className={cn(
              'bg-primary absolute inset-y-0.5 left-0.5 w-11 rounded-full transition-transform duration-200 ease-out motion-reduce:transition-none',
              vietnamese && 'translate-x-11',
            )}
          />
          <span
            aria-hidden
            className={cn('relative', !vietnamese && 'text-primary-foreground')}
          >
            ENG
          </span>
          <span
            aria-hidden
            className={cn('relative', vietnamese && 'text-primary-foreground')}
          >
            VIE
          </span>
        </button>
      </SettingRow>
      <div className="flex flex-col gap-2 py-3">
        <div className="flex items-center justify-between gap-4">
          <label
            htmlFor={rateId}
            className="text-foreground text-sm font-medium"
          >
            {t('conversation.voice.readingRate')}
          </label>
          <output
            htmlFor={rateId}
            className="text-muted-foreground text-sm tabular-nums"
          >
            {rate.toFixed(2)}×
          </output>
        </div>
        <div className="text-muted-foreground flex items-center gap-3">
          <Turtle aria-hidden className="size-4 shrink-0" />
          <input
            className={cn(
              focusRing,
              'accent-primary h-7 min-w-0 flex-1 cursor-pointer rounded-sm',
            )}
            id={rateId}
            type="range"
            min={0.5}
            max={1.5}
            step={0.05}
            value={rate}
            onChange={(event) =>
              setPreferences({ rate: Number(event.target.value) })
            }
          />
          <Rabbit aria-hidden className="size-4 shrink-0" />
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-3 pt-3">
        <Button
          variant="outline"
          size="field"
          shape="pill"
          disabled={!supported || !voice}
          onClick={() => read(sample[language])}
        >
          {active ? <Square aria-hidden /> : <Volume2 aria-hidden />}
          {t(active ? 'brand.voice.stop' : 'brand.voice.preview')}
        </Button>
        <p role="status" className="text-muted-foreground text-sm">
          {!supported
            ? t('brand.voice.unsupported')
            : voice
              ? t('brand.voice.local', { name: voice.name })
              : t('conversation.voice.noLocalVoice')}
        </p>
        {failed ? (
          <p role="alert" className="text-destructive text-sm">
            {t('brand.voice.error')}
          </p>
        ) : null}
      </div>
    </SettingRows>
  );
}

export default function VoiceSettings() {
  const { t } = useTranslation();
  return (
    <section className="flex flex-col gap-4">
      <SectionHeader title={t('brand.voice.title')} />
      <VoiceSettingsFields />
    </section>
  );
}
