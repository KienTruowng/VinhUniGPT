import type { Voice } from 'expo-speech';
import type { SpeechLanguage } from './deviceSpeech';

export function voiceQuality(voice: Voice): number {
  if (/(?:^|[.-])premium(?:[.-]|$)/i.test(voice.identifier)) return 2;
  return voice.quality === 'Enhanced' || /(?:^|[.-])enhanced(?:[.-]|$)/i.test(voice.identifier) ? 1 : 0;
}

/** Prefer a higher-quality installed voice, then the exact dialect at that quality. */
export function chooseDeviceVoice(voices: Voice[], language: SpeechLanguage) {
  const tag = language.toLowerCase();
  const prefix = tag.split('-')[0];
  const rank = (voice: Voice) => voiceQuality(voice) * 2 + Number(voice.language.toLowerCase() === tag);
  return voices.filter(voice => voice.language.toLowerCase().split('-')[0] === prefix)
    .sort((left, right) => rank(right) - rank(left))[0];
}
