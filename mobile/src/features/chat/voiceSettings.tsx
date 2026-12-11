import Slider from '@react-native-community/slider';
import { useFocusEffect } from 'expo-router';
import * as Speech from 'expo-speech';
import { useCallback, useRef, useState } from 'react';
import { AppState, StyleSheet, Switch, Text, View } from 'react-native';
import { messageOf } from '../../api/client';
import { useInterfaceText } from '../../auth/session';
import { Label, State } from '../../ui/primitives';
import { SettingsGroup, SettingsRow } from '../../ui/settings';
import { SettingsPill } from '../../ui/settingsAppearance';
import { TabIcon } from '../../ui/tabIcon';
import { useTheme } from '../../ui/theme';
import { type SpeechLanguage, useDeviceSpeech } from './deviceSpeech';
import { chooseDeviceVoice, voiceQuality } from './speechVoices';

const sample: Record<SpeechLanguage, string> = {
  'vi-VN': 'Xin chào. Tôi là VinhUniGPT, trợ lý tri thức của Trường Đại học Vinh.',
  'en-US': 'Hello. This is a preview of the English reading voice. You can change the reading speed in settings.',
};

export function VoiceSettings() {
  const { colors } = useTheme();
  const t = useInterfaceText();
  const { preferences, ready, save } = useDeviceSpeech();
  const [voices, setVoices] = useState<Speech.Voice[]>();
  const [playing, setPlaying] = useState(false);
  const [sliderRate, setSliderRate] = useState<number>();
  const [error, setError] = useState<string>();
  const generation = useRef(0);
  const voice = chooseDeviceVoice(voices ?? [], preferences.language);
  const vietnamese = preferences.language === 'vi-VN';
  const rate = sliderRate ?? preferences.rate;
  const voiceDetail = voice
    ? (!vietnamese && voiceQuality(voice) === 0
      ? `${voice.name} · ${t('Giọng chuẩn. Có thể tải giọng tiếng Anh nâng cao trong Cài đặt iOS → Trợ năng → Nội dung được đọc → Giọng nói.',
        'Standard voice. Download an enhanced English voice from iOS Settings → Accessibility → Spoken Content → Voices.')}`
      : voice.name)
    : voices ? t('Chưa có giọng phù hợp. Mở Cài đặt iOS → Trợ năng → Nội dung được đọc → Giọng nói để thêm giọng.',
      'No matching voice. Open iOS Settings → Accessibility → Spoken Content → Voices to add one.')
      : t('Đang kiểm tra giọng đọc trên iPhone…', 'Checking the voices on this iPhone…');

  const stop = useCallback(() => {
    generation.current += 1;
    setPlaying(false);
    void Speech.stop().catch(() => undefined);
  }, []);

  useFocusEffect(useCallback(() => {
    let active = true;
    const refresh = () => {
      void Speech.getAvailableVoicesAsync().then(items => {
        if (active) setVoices(items);
      }, () => { if (active) setVoices([]); });
    };
    refresh();
    const app = AppState.addEventListener('change', state => {
      if (state === 'active') refresh();
      else stop();
    });
    return () => { active = false; app.remove(); stop(); };
  }, [stop]));

  function update(changes: Parameters<typeof save>[0]) {
    if (changes.language !== undefined || changes.rate !== undefined) stop();
    setError(undefined);
    void save(changes).catch(failure => setError(messageOf(failure)));
  }

  function preview() {
    if (playing) { stop(); return; }
    if (!voice || !ready) return;
    const ticket = ++generation.current;
    const done = () => { if (generation.current === ticket) setPlaying(false); };
    const failed = () => {
      if (generation.current !== ticket) return;
      setError(t('Không thể phát giọng đọc trên iPhone.', 'Could not play the voice on this iPhone.'));
      done();
    };
    setPlaying(true);
    setError(undefined);
    void Speech.stop().then(() => {
      if (generation.current !== ticket) return;
      Speech.speak(sample[preferences.language], {
        language: voice.language, voice: voice.identifier, rate: preferences.rate,
        useApplicationAudioSession: false, onDone: done, onStopped: done, onError: failed,
      });
    }).catch(failed);
  }

  return <SettingsGroup title={t('Giọng nói trên thiết bị', 'On-device voice')} icon="waveform">
    <SettingsRow icon="volume" title={t('Ngôn ngữ giọng đọc', 'Voice language')} subtitle={vietnamese ? t('Tiếng Việt', 'Vietnamese') : t('Tiếng Anh', 'English')}>
      <SettingsPill label={t('Ngôn ngữ giọng đọc: tiếng Việt', 'Voice language: Vietnamese')} rightSelected={vietnamese} disabled={!ready}
        onPress={() => update({ language: vietnamese ? 'en-US' : 'vi-VN' })}>
        <Text style={[local.code, { color: vietnamese ? colors.quiet : colors.onAccent }]}>ENG</Text>
        <Text style={[local.code, { color: vietnamese ? colors.onAccent : colors.quiet }]}>VIE</Text>
      </SettingsPill>
    </SettingsRow>
    <View style={[local.inset, { borderColor: colors.border }]}>
      <View style={local.rateLabel}><Label>{t('Tốc độ đọc', 'Reading speed')}</Label><Label quiet>{rate.toFixed(2)}×</Label></View>
      <View style={local.sliderRow}>
        <TabIcon name="turtle" size={19} color={colors.quiet} />
        <Slider accessibilityLabel={t('Tốc độ đọc', 'Reading speed')} minimumValue={0.5} maximumValue={1.5} step={0.05}
          value={preferences.rate} disabled={!ready} style={local.slider}
          minimumTrackTintColor={colors.accent} maximumTrackTintColor={colors.border}
          onValueChange={setSliderRate} onSlidingComplete={next => {
            update({ rate: Math.round(next * 20) / 20 });
            setSliderRate(undefined);
          }} />
        <TabIcon name="rabbit" size={19} color={colors.quiet} />
      </View>
    </View>
    <SettingsRow icon={playing ? 'stop' : 'volume'} title={playing ? t('Dừng nghe thử', 'Stop preview') : t('Nghe thử giọng đọc', 'Preview voice')} divided
      subtitle={voiceDetail}
      disabled={!ready || !voice} onPress={preview} />
    <SettingsRow icon="waveform" title={t('Tự động đọc câu trả lời mới', 'Read new answers automatically')} divided>
      <Switch accessibilityLabel={t('Tự động đọc câu trả lời mới', 'Read new answers automatically')} value={preferences.autoRead}
        disabled={!ready} onValueChange={autoRead => update({ autoRead })} />
    </SettingsRow>
    <State error={error} />
  </SettingsGroup>;
}

const local = StyleSheet.create({
  code: { fontSize: 12, fontWeight: '600' },
  inset: { gap: 2, paddingHorizontal: 13, paddingTop: 10, borderTopWidth: StyleSheet.hairlineWidth },
  rateLabel: { flexDirection: 'row', justifyContent: 'space-between', gap: 8 },
  sliderRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  slider: { flex: 1, height: 44 },
});
