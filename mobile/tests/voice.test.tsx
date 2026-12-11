import { act, renderHook } from '@testing-library/react-native';
import { useLocalDictation } from '../src/features/chat/voice';

jest.mock('expo', () => {
  const module = {
    addListener: jest.fn(() => ({ remove: jest.fn() })),
    supportsOnDeviceRecognition: jest.fn(),
    requestPermissionsAsync: jest.fn(),
    getSupportedLocales: jest.fn(),
    start: jest.fn(),
    stop: jest.fn(),
    abort: jest.fn(),
  };
  return { requireOptionalNativeModule: () => module };
});
const mockSpeech = jest.requireMock('expo').requireOptionalNativeModule() as {
  supportsOnDeviceRecognition: jest.Mock;
  requestPermissionsAsync: jest.Mock;
  getSupportedLocales: jest.Mock;
  start: jest.Mock;
  abort: jest.Mock;
};

beforeEach(() => {
  jest.clearAllMocks();
  mockSpeech.supportsOnDeviceRecognition.mockReturnValue(true);
  mockSpeech.requestPermissionsAsync.mockResolvedValue({ granted: true });
});

test('dictation requires the installed language and starts local recognition only', async () => {
  const report = jest.fn();
  const { result } = await renderHook(() =>
    useLocalDictation({ setDraft: jest.fn(), report, language: 'vi-VN' }));

  mockSpeech.getSupportedLocales.mockResolvedValue({ installedLocales: ['en-US'] });
  await act(async () => result.current.toggle());
  expect(mockSpeech.start).not.toHaveBeenCalled();
  expect(report).toHaveBeenCalledTimes(1);

  mockSpeech.getSupportedLocales.mockResolvedValue({ installedLocales: ['vi_VN'] });
  await act(async () => result.current.toggle());
  expect(mockSpeech.start).toHaveBeenCalledWith({
    lang: 'vi-VN', interimResults: true, requiresOnDeviceRecognition: true,
  });
  expect(result.current.recording).toBe(true);
  await act(async () => result.current.cancel());
  expect(mockSpeech.abort).toHaveBeenCalledTimes(1);
  expect(result.current.recording).toBe(false);
});

test('closing voice while waiting for permission does not later start the microphone', async () => {
  const { result } = await renderHook(() =>
    useLocalDictation({ setDraft: jest.fn(), report: jest.fn(), language: 'vi-VN' }));
  let grant!: (value: { granted: boolean }) => void;
  mockSpeech.requestPermissionsAsync.mockReturnValueOnce(new Promise(resolve => { grant = resolve; }));
  await act(async () => { void result.current.toggle(); });
  await act(async () => result.current.cancel());
  await act(async () => { grant({ granted: true }); });
  expect(mockSpeech.getSupportedLocales).not.toHaveBeenCalled();
  expect(mockSpeech.start).not.toHaveBeenCalled();
});
