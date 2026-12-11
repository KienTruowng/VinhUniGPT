import { fireEvent, render, screen } from '@testing-library/react-native';
import * as SecureStore from 'expo-secure-store';
import * as Speech from 'expo-speech';
import { DeviceSpeechProvider } from '../src/features/chat/deviceSpeech';
import { chooseDeviceVoice } from '../src/features/chat/speechVoices';
import { VoiceSettings } from '../src/features/chat/voiceSettings';

jest.mock('expo-router', () => ({ useFocusEffect: (callback: () => void) => jest.requireActual('react').useEffect(callback, [callback]) }));
jest.mock('expo-secure-store', () => ({ getItemAsync: jest.fn(), setItemAsync: jest.fn() }));
jest.mock('expo-speech', () => ({ getAvailableVoicesAsync: jest.fn(), speak: jest.fn(), stop: jest.fn() }));
jest.mock('@react-native-community/slider', () => jest.requireActual('react-native').View);

const voice = (language: string, identifier: string): Speech.Voice =>
  ({ language, identifier, name: identifier, quality: 'Default' as Speech.Voice['quality'] });

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(SecureStore.getItemAsync).mockResolvedValue(null);
  jest.mocked(SecureStore.setItemAsync).mockResolvedValue();
  jest.mocked(Speech.stop).mockResolvedValue();
  jest.mocked(Speech.getAvailableVoicesAsync).mockResolvedValue([voice('vi-VN', 'vi-device'), voice('en-US', 'en-device')]);
});

test('previews Vietnamese and English at the selected rate and retains settings after reopening', async () => {
  const first = await render(<DeviceSpeechProvider><VoiceSettings /></DeviceSpeechProvider>);
  await fireEvent.press(screen.getByRole('button', { name: /Nghe thử giọng đọc/ }));
  expect(Speech.speak).toHaveBeenLastCalledWith(expect.stringMatching(/^Xin chào/),
    expect.objectContaining({ voice: 'vi-device', rate: 1 }));
  await fireEvent.press(screen.getByRole('button', { name: /Dừng nghe thử/ }));
  await fireEvent.press(screen.getByRole('switch', { name: /Ngôn ngữ giọng đọc/ }));
  await fireEvent(screen.getByLabelText('Tốc độ đọc'), 'slidingComplete', 1.25);
  await fireEvent.press(screen.getByRole('button', { name: /Nghe thử giọng đọc/ }));
  expect(Speech.speak).toHaveBeenLastCalledWith(expect.stringMatching(/^Hello/),
    expect.objectContaining({ voice: 'en-device', rate: 1.25 }));
  const persisted = jest.mocked(SecureStore.setItemAsync).mock.lastCall?.[1] ?? null;
  await first.unmount();
  jest.mocked(SecureStore.getItemAsync).mockResolvedValue(persisted);
  await render(<DeviceSpeechProvider><VoiceSettings /></DeviceSpeechProvider>);
  expect(screen.getByText('1.25×')).toBeDefined();
  expect(screen.getByRole('switch', { name: /Ngôn ngữ giọng đọc/, checked: false })).toBeDefined();
});

test('does not play an unrelated voice when a Vietnamese voice is missing', async () => {
  jest.mocked(Speech.getAvailableVoicesAsync).mockResolvedValue([voice('en-US', 'en-device')]);
  await render(<DeviceSpeechProvider><VoiceSettings /></DeviceSpeechProvider>);
  await fireEvent.press(screen.getByRole('button', { name: /Nghe thử giọng đọc/, disabled: true }));
  expect(screen.getByText(/Chưa có giọng phù hợp/)).toBeDefined();
  expect(Speech.speak).not.toHaveBeenCalled();
});

test('prefers an installed enhanced English voice over the compact voice', () => {
  const compact = voice('en-US', 'com.apple.voice.compact.en-US.Test');
  const enhanced = { ...voice('en-GB', 'en-enhanced'), quality: 'Enhanced' as Speech.Voice['quality'] };
  const premium = voice('en-US', 'com.apple.voice.premium.en-US.Test');
  expect(chooseDeviceVoice([compact, enhanced], 'en-US')).toBe(enhanced);
  expect(chooseDeviceVoice([compact, enhanced, premium], 'en-US')).toBe(premium);
});
