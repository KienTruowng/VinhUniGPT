import { fireEvent, render, screen, within } from '@testing-library/react-native';
import { Keyboard, KeyboardAvoidingView } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import Chat from '../app/(tabs)/chat';
import type { SSEFrame } from '../src/api/sse';
import { ThemeProvider } from '../src/ui/theme';

const mockStream = jest.fn().mockResolvedValue(undefined);
const mockJson = jest.fn();
const mockSpeechSpeak = jest.fn();
const mockSpeechStop = jest.fn().mockResolvedValue(undefined);
const mockSpeechPause = jest.fn().mockResolvedValue(undefined);
const mockSpeechResume = jest.fn().mockResolvedValue(undefined);

jest.mock('expo-router', () => ({ useFocusEffect: jest.fn(), useRouter: () => ({}) }));
jest.mock('expo-speech', () => ({
  stop: () => mockSpeechStop(), pause: () => mockSpeechPause(), resume: () => mockSpeechResume(),
  speak: (...args: unknown[]) => mockSpeechSpeak(...args), maxSpeechInputLength: 10000,
  getAvailableVoicesAsync: () => Promise.resolve([{ identifier: 'qa-vi', language: 'vi-VN', quality: 'Default' }]),
}));
jest.mock('react-native/Libraries/Components/Keyboard/KeyboardAvoidingView', () => ({
  __esModule: true,
  default: jest.fn(({ children }) => children),
}));
jest.mock('../src/auth/session', () => ({
  useSession: () => ({ api: { stream: mockStream, json: mockJson }, profile: { university_role: 'student' } }),
  useInterfaceText: () => (vi: string) => vi,
}));
jest.mock('../src/hooks/useResource', () => ({
  useResource: () => ({ data: { user_selection: true, default_mode: 'qwen', qwen: { status: 'ready' } } }),
}));
jest.mock('../src/state/workspace', () => ({ useWorkspace: () => ({ selected: [] }) }));
jest.mock('../src/features/chat/deviceSpeech', () => ({
  useDeviceSpeech: () => ({ preferences: { language: 'vi-VN', autoRead: false } }),
}));
jest.mock('../src/features/chat/voice', () => ({
  useLocalDictation: () => ({ available: false, cancel: jest.fn() }),
}));
jest.mock('../src/features/chat/campusRecorder', () => ({
  useCampusRecorder: () => ({ state: 'idle', cancel: jest.fn() }),
}));
jest.mock('../src/features/chat/drawer', () => ({ ChatDrawer: () => null }));
jest.mock('../src/features/chat/markdown', () => ({ Markdown: () => null }));

const renderChat = () => render(
  <SafeAreaProvider initialMetrics={{
    frame: { x: 0, y: 0, width: 393, height: 852 },
    insets: { top: 59, bottom: 34, left: 0, right: 0 },
  }}>
    <ThemeProvider><Chat /></ThemeProvider>
  </SafeAreaProvider>,
);

test('keyboard avoidance does not count the chat header and safe area twice', async () => {
  await renderChat();
  expect(KeyboardAvoidingView).toHaveBeenCalledWith(expect.objectContaining({
    behavior: 'padding', keyboardVerticalOffset: 0,
  }), undefined);
});

test('sending a valid question dismisses the keyboard before starting the stream', async () => {
  const dismiss = jest.spyOn(Keyboard, 'dismiss').mockImplementation(() => undefined);
  try {
    await renderChat();
    await fireEvent.changeText(screen.getByLabelText('Hỏi VinhUniGPT'), 'Câu hỏi QA');
    await fireEvent.press(screen.getByRole('button', { name: 'Gửi câu hỏi' }));

    expect(dismiss).toHaveBeenCalledTimes(1);
    expect(mockStream).toHaveBeenCalledTimes(1);
    expect(dismiss.mock.invocationCallOrder[0] ?? Infinity).toBeLessThan(mockStream.mock.invocationCallOrder[0] ?? 0);
  } finally {
    dismiss.mockRestore();
    mockStream.mockClear();
  }
});

test('editing a failed question uses its original position and message ID', async () => {
  const id = 'a1234567-1abc-4234-abcd-1234567890ab';
  const failedMessage = 'b1234567-1abc-4234-abcd-1234567890ab';
  mockStream.mockClear();
  mockStream.mockImplementationOnce(async (_path, _options, onFrame: (frame: SSEFrame) => void) => {
    onFrame({ type: 'id', id });
    onFrame({ type: 'message_id', message_id: failedMessage });
    onFrame({ type: 'error', code: 'gemini_unavailable', error: 'Gemini đã đạt giới hạn sử dụng.' });
    onFrame({ type: 'end' });
  });
  await renderChat();
  await fireEvent.changeText(screen.getByLabelText('Hỏi VinhUniGPT'), 'Câu hỏi QA');
  await fireEvent.press(screen.getByRole('button', { name: 'Gửi câu hỏi' }));

  const edit = await within(screen.getByTestId('chat-composer'))
    .findByRole('button', { name: 'Sửa câu hỏi để gửi lại' });
  await fireEvent.press(edit);
  await fireEvent.changeText(screen.getByLabelText('Hỏi VinhUniGPT'), 'Câu hỏi QA đã sửa');
  await fireEvent.press(screen.getByRole('button', { name: 'Gửi câu hỏi' }));

  expect(mockStream.mock.calls[1]?.[1].body).toMatchObject({
    conversation_id: id, index: 0, retry_message_id: failedMessage, question: 'Câu hỏi QA đã sửa',
  });
  expect(screen.queryByText('Câu hỏi QA')).toBeNull();
});

test('an evidence refusal with no sources is not labeled as a document extract', async () => {
  mockStream.mockImplementationOnce(async (_path, _options, onFrame: (frame: SSEFrame) => void) => {
    onFrame({ type: 'answer_origin', provider: 'structured' });
    onFrame({ type: 'answer', answer: 'Tài liệu hiện có chưa đủ căn cứ để trả lời câu hỏi này.' });
    onFrame({ type: 'end' });
  });
  await renderChat();
  await fireEvent.changeText(screen.getByLabelText('Hỏi VinhUniGPT'), 'Câu hỏi QA');
  await fireEvent.press(screen.getByRole('button', { name: 'Gửi câu hỏi' }));
  expect(await screen.findByRole('button', { name: 'Đọc to' })).toBeVisible();
  expect(screen.queryByText('Trích xuất từ văn bản')).toBeNull();
});

test('saves, switches and removes feedback using the same persisted answer position as Web', async () => {
  const id = 'a1234567-1abc-4234-abcd-1234567890ab';
  mockJson.mockResolvedValue({ success: true });
  mockStream.mockImplementationOnce(async (_path, _options, onFrame: (frame: SSEFrame) => void) => {
    onFrame({ type: 'id', id });
    onFrame({ type: 'answer', answer: '**Kết quả kiểm thử**' });
    onFrame({ type: 'end' });
  });
  await renderChat();
  await fireEvent.changeText(screen.getByLabelText('Hỏi VinhUniGPT'), 'Câu hỏi QA');
  await fireEvent.press(screen.getByRole('button', { name: 'Gửi câu hỏi' }));

  await fireEvent.press(screen.getByRole('button', { name: 'Hữu ích' }));
  expect(await screen.findByRole('button', { name: 'Bỏ đánh giá hữu ích', selected: true })).toBeDefined();
  await fireEvent.press(screen.getByRole('button', { name: 'Chưa hữu ích' }));
  const dislike = await screen.findByRole('button', { name: 'Bỏ đánh giá chưa hữu ích', selected: true });
  await fireEvent.press(dislike);
  expect(await screen.findByRole('button', { name: 'Chưa hữu ích', selected: false })).toBeDefined();
  expect(mockJson.mock.calls).toEqual(['like', 'dislike', null].map(feedback => ['/api/feedback', {
    method: 'POST', body: { conversation_id: id, question_index: 0, feedback },
  }]));
});

test('pauses and continues the same native utterance, then stops and restores the speaker', async () => {
  mockSpeechSpeak.mockClear();
  mockSpeechSpeak.mockImplementation((_text, options) => options.onStart?.());
  mockSpeechStop.mockClear();
  mockStream.mockImplementationOnce(async (_path, _options, onFrame: (frame: SSEFrame) => void) => {
    onFrame({ type: 'answer', answer: '**Kết quả kiểm thử** [1].' });
    onFrame({ type: 'end' });
  });
  await renderChat();
  await fireEvent.changeText(screen.getByLabelText('Hỏi VinhUniGPT'), 'Câu hỏi QA');
  await fireEvent.press(screen.getByRole('button', { name: 'Gửi câu hỏi' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Đọc to' }));
  expect(mockSpeechSpeak).toHaveBeenCalledTimes(1);
  const pause = await screen.findByRole('button', { name: 'Tạm dừng đọc' });
  await fireEvent.press(pause);
  expect(mockSpeechPause).toHaveBeenCalledTimes(1);
  const resume = await screen.findByRole('button', { name: 'Tiếp tục đọc' });
  await fireEvent.press(resume);
  expect(mockSpeechResume).toHaveBeenCalledTimes(1);
  expect(mockSpeechSpeak).toHaveBeenCalledTimes(1);
  await fireEvent.press(screen.getByRole('button', { name: 'Dừng đọc' }));
  expect(mockSpeechStop).toHaveBeenCalledTimes(2);
  expect(screen.getByRole('button', { name: 'Đọc to' })).toBeDefined();
});
