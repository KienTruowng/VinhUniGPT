import { fetch as expoFetch } from 'expo/fetch';
import { consumeSSE, type SSEFrame } from './sse';

export class ApiError extends Error {
  constructor(public readonly status: number, message: string) {
    super(message);
  }
}

export const deny = (error: unknown) => error instanceof ApiError && [401, 403, 404].includes(error.status);
export const messageOf = (error: unknown) =>
  error instanceof Error ? error.message : 'Không thể hoàn tất yêu cầu.';
export const encode = encodeURIComponent;

type Options = {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: object | FormData | Blob;
  signal?: AbortSignal;
  headers?: Record<string, string>;
};

export class ApiClient {
  constructor(private readonly origin: string, private readonly token?: string,
    private readonly expire: () => void = () => undefined) {}

  private send(path: string, options: Options, signal: AbortSignal) {
    if (!path.startsWith('/') || path.startsWith('//')) throw new Error('Đường dẫn API không hợp lệ.');
    const headers: Record<string, string> = { 'X-DocsGPT-Workspace': 'personal', ...options.headers };
    if (this.token) headers.Authorization = `Bearer ${this.token}`;
    const multipart = options.body instanceof FormData;
    const audio = headers['Content-Type'] === 'audio/mp4';
    if (options.body && !multipart && !audio) headers['Content-Type'] = 'application/json';
    return expoFetch(this.origin + path, {
      method: options.method ?? 'GET',
      headers, signal, credentials: 'omit', redirect: 'manual',
      body: audio ? options.body as Blob : multipart ? options.body as FormData
        : options.body ? JSON.stringify(options.body) : undefined,
    });
  }

  private async request<T>(path: string, options: Options, decode: (response: Awaited<ReturnType<typeof expoFetch>>) => Promise<T>): Promise<T> {
    const timeout = new AbortController();
    const abort = () => timeout.abort();
    options.signal?.addEventListener('abort', abort, { once: true });
    if (options.signal?.aborted) abort();
    const timer = setTimeout(abort, options.body instanceof FormData ? 180_000 : 30_000);
    try {
      const response = await this.send(path, options, timeout.signal);
      if (!response.ok) await this.refuse(response);
      return await decode(response);
    } catch (error) {
      if (error instanceof ApiError || options.signal?.aborted) throw error;
      throw new Error(timeout.signal.aborted ? 'Máy chủ phản hồi quá chậm.' : 'Không thể kết nối với máy chủ.');
    } finally {
      clearTimeout(timer);
      options.signal?.removeEventListener('abort', abort);
    }
  }

  private async refuse(response: Awaited<ReturnType<typeof expoFetch>>): Promise<never> {
    const status = response.status;
    if (status === 401 && this.token) this.expire();
    const body: unknown = response.headers.get('content-type')?.includes('application/json')
      ? await response.json().catch(() => null) : null;
    const detail = body && typeof body === 'object' && 'message' in body && typeof body.message === 'string'
      ? body.message.slice(0, 350) : undefined;
    const messages: Record<number, string> = {
      401: 'Thông tin đăng nhập không đúng hoặc phiên đã hết hạn.',
      403: 'Bạn không có quyền thực hiện thao tác này.',
      404: 'Nội dung không còn khả dụng.',
      413: 'Tệp quá lớn.', 429: 'Đã đạt giới hạn yêu cầu. Vui lòng chờ trước khi thử lại.',
      502: 'Gateway chưa nhận được phản hồi từ máy chủ.',
      503: 'Máy chủ tạm thời không khả dụng. Vui lòng thử lại sau.',
    };
    throw new ApiError(status, status < 500 && detail ? detail : messages[status] ?? `Yêu cầu thất bại (HTTP ${status}).`);
  }

  json<T>(path: string, options: Options = {}): Promise<T> {
    return this.request(path, options, response => response.json() as Promise<T>);
  }

  transcribe(audio: Blob, language: 'vi' | 'en', signal: AbortSignal): Promise<{ text: string }> {
    return this.json(`/api/vinhgpt/speech/transcribe?language=${language}`, {
      method: 'POST', body: audio, signal, headers: { 'Content-Type': 'audio/mp4' },
    });
  }

  /** Bound document downloads while retaining a native streaming response body. */
  bytes(path: string, options: Options = {}): Promise<Uint8Array> {
    return this.request(path, options, async response => {
      const maximum = 30 * 1024 * 1024;
      const reader = response.body?.getReader();
      if (!reader) throw new ApiError(502, 'Không đọc được tệp.');
      try {
        if (Number(response.headers.get('content-length')) > maximum) {
          throw new ApiError(413, 'Tệp vượt quá giới hạn xem 30 MB.');
        }
        const chunks: Uint8Array[] = [];
        let size = 0;
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          size += value.length;
          if (size > maximum) throw new ApiError(413, 'Tệp vượt quá giới hạn xem 30 MB.');
          chunks.push(value);
        }
        const bytes = new Uint8Array(size);
        let offset = 0;
        for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
        return bytes;
      } finally {
        void reader.cancel().catch(() => undefined);
        reader.releaseLock();
      }
    });
  }

  async stream(path: string, options: Options, onFrame: (frame: SSEFrame) => void,
    waitForEnd = true): Promise<void> {
    const watchdog = new AbortController();
    const abort = () => watchdog.abort();
    let timer: ReturnType<typeof setTimeout>;
    let timedOut = false;
    const heard = () => {
      clearTimeout(timer);
      timer = setTimeout(() => { timedOut = true; abort(); }, 45_000);
    };
    options.signal?.addEventListener('abort', abort, { once: true });
    if (options.signal?.aborted) abort();
    heard();
    try {
      const response = await this.send(path, {
        ...options, headers: { Accept: 'text/event-stream', ...options.headers },
      }, watchdog.signal).catch(() => {
        throw new Error('Không thể kết nối với máy chủ. Kiểm tra mạng rồi mở lại lịch sử trước khi gửi lại.');
      });
      if (!response.ok) await this.refuse(response);
      if (!response.body || !response.headers.get('content-type')?.includes('text/event-stream')) {
        throw new Error('Máy chủ không trả luồng sự kiện.');
      }
      try {
        await consumeSSE(response.body, onFrame, heard);
      } catch (error) {
        if (waitForEnd || timedOut || !messageOf(error).startsWith('Kết nối bị gián đoạn.')) throw error;
      }
    } catch (error) {
      if (timedOut) throw new Error('Luồng phản hồi đã hết thời gian chờ. Kiểm tra lịch sử trước khi gửi lại.');
      throw error;
    } finally {
      clearTimeout(timer!);
      options.signal?.removeEventListener('abort', abort);
    }
  }
}
