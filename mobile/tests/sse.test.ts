import { TextDecoder, TextEncoder } from 'node:util';
import { ReadableStream } from 'node:stream/web';
import { consumeSSE, SSEParser } from '../src/api/sse';
import { applyChatFrame, type LiveTurn } from '../src/features/chat/conversation';

beforeAll(() => {
  Object.defineProperty(globalThis, 'TextDecoder', { configurable: true, value: TextDecoder });
});

test('preserves split Vietnamese UTF-8, split CRLF, comments and successive frames', () => {
  const encoder = new TextEncoder();
  const bytes = encoder.encode(': keepalive\r\ndata: {"type":"answer",\r\ndata: "answer":"Điều khoản"}\r\n\r\ndata: {"type":"end"}\n\n');
  const parser = new SSEParser();
  const frames = Array.from(bytes).flatMap(byte => parser.push(Uint8Array.of(byte)));
  expect(frames).toEqual([{ type: 'answer', answer: 'Điều khoản' }, { type: 'end' }]);
});

test('rejects premature disconnect, accepts error and complete streams', async () => {
  function body(value: string) {
    return new ReadableStream<Uint8Array>({ start(controller) {
      controller.enqueue(new TextEncoder().encode(value));
      controller.close();
    } }) as unknown as globalThis.ReadableStream<Uint8Array>;
  }
  await expect(consumeSSE(body('data: {"type":"answer","answer":"5"}\n\n'), jest.fn(), jest.fn()))
    .rejects.toThrow('Kết nối bị gián đoạn');
  const emit = jest.fn();
  await expect(consumeSSE(body('data: {"type":"error","code":"server_error"}\n\n'), emit, jest.fn())).resolves.toBeUndefined();
  expect(emit).toHaveBeenCalledWith({ type: 'error', code: 'server_error' });
});

test('a native socket failure asks the user to check the saved history in Vietnamese', async () => {
  const body = new ReadableStream<Uint8Array>({
    start(controller) { controller.error(new Error('Native socket closed')); },
  }) as unknown as globalThis.ReadableStream<Uint8Array>;
  await expect(consumeSSE(body, jest.fn(), jest.fn())).rejects.toThrow(
    'Kết nối bị gián đoạn. Mở lại lịch sử trước khi gửi lại.',
  );
});

test('discards streamed content and ignores further data after a source revocation', () => {
  const live: LiveTurn = { ended: false, reduced: false, turn: { response: 'Nội dung', sources: [{ source_id: 'source' }] } };
  const revoked = applyChatFrame(live, { type: 'error', code: 'document_access_changed' });
  expect(revoked.turn.response).toBe('');
  expect(revoked.turn.sources).toEqual([]);
  expect(applyChatFrame(revoked, { type: 'answer', answer: 'late' })).toBe(revoked);
  expect(applyChatFrame(revoked, { type: 'source', source: [{ source_id: 'late' }] })).toBe(revoked);
});

test('preserves the actual model sent by the backend', () => {
  const live: LiveTurn = { ended: false, reduced: false, turn: {} };
  expect(applyChatFrame(live, { type: 'answer_origin', provider: 'gemini', model: 'gemini-3.5-flash-lite' })
    .turn.metadata?.answer_origin).toEqual({ provider: 'gemini', model: 'gemini-3.5-flash-lite' });
});
