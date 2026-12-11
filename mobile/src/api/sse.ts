export type SSEFrame = { type: string; [field: string]: unknown };

/** An SSE parser that keeps decoder and line state across reads. */
export class SSEParser {
  private decoder = new TextDecoder('utf-8');
  private pending = '';
  private data: string[] = [];
  private dataLength = 0;

  push(chunk?: Uint8Array): SSEFrame[] {
    this.pending += chunk ? this.decoder.decode(chunk, { stream: true }) : this.decoder.decode();
    const frames: SSEFrame[] = [];
    let offset = 0;
    const lineBreak = /\r\n|\r|\n/g;
    for (let match = lineBreak.exec(this.pending); match; match = lineBreak.exec(this.pending)) {
      if (chunk && match[0] === '\r' && lineBreak.lastIndex === this.pending.length) break;
      const line = this.pending.slice(offset, match.index);
      offset = lineBreak.lastIndex;
      if (!line) {
        if (this.data.length) {
          const value: unknown = JSON.parse(this.data.join('\n'));
          if (value && typeof value === 'object' && 'type' in value && typeof value.type === 'string') {
            frames.push(value as SSEFrame);
          }
          this.data = [];
          this.dataLength = 0;
        }
      } else if (line.startsWith('data:')) {
        const value = line.slice(5).replace(/^ /, '');
        this.dataLength += value.length + 1;
        if (this.dataLength > 2_000_000) throw new Error('Phản hồi vượt giới hạn hiển thị.');
        this.data.push(value);
      }
    }
    this.pending = this.pending.slice(offset);
    if (this.pending.length > 2_000_000) throw new Error('Phản hồi vượt giới hạn hiển thị.');
    return frames;
  }
}

/** Read real response chunks. Completion requires end or a server error frame. */
export async function consumeSSE(
  body: ReadableStream<Uint8Array>,
  onFrame: (frame: SSEFrame) => void,
  heard: () => void,
): Promise<void> {
  const reader = body.getReader();
  const parser = new SSEParser();
  const interrupted = 'Kết nối bị gián đoạn. Mở lại lịch sử trước khi gửi lại.';
  let sawError = false;
  try {
    for (;;) {
      const { done, value } = await reader.read().catch(() => { throw new Error(interrupted); });
      heard();
      for (const frame of parser.push(value)) {
        onFrame(frame);
        if (frame.type === 'end') return;
        if (frame.type === 'error') sawError = true;
      }
      if (done) {
        if (sawError) return;
        throw new Error(interrupted);
      }
    }
  } finally {
    void reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}
