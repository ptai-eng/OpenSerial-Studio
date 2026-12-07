import type { WebSerialPortLike } from './espFlasher.ts';

const asciiEncoder = new TextEncoder();

export function createAbortError(message = 'Operation aborted by user.'): DOMException {
  return new DOMException(message, 'AbortError');
}

export function isAbortLikeError(err: unknown): boolean {
  return Boolean(
    err &&
      typeof err === 'object' &&
      'name' in err &&
      (err as { name?: unknown }).name === 'AbortError',
  );
}

export function throwIfAborted(signal?: AbortSignal, message?: string): void {
  if (signal?.aborted) {
    throw createAbortError(message);
  }
}

export function sleepAbortable(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) {
    return signal?.aborted ? Promise.reject(createAbortError()) : Promise.resolve();
  }
  return new Promise<void>((resolve, reject) => {
    if (signal?.aborted) {
      reject(createAbortError());
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      reject(createAbortError());
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function findPatternIndex(haystack: Uint8Array, needle: Uint8Array, fromIndex = 0): number {
  if (needle.length === 0) return fromIndex;
  const maxStart = haystack.length - needle.length;
  for (let i = Math.max(0, fromIndex); i <= maxStart; i++) {
    let matched = true;
    for (let j = 0; j < needle.length; j++) {
      if (haystack[i + j] !== needle[j]) {
        matched = false;
        break;
      }
    }
    if (matched) return i;
  }
  return -1;
}

/**
 * Leak-proof buffered Web Serial byte session shared by browser-direct flashers
 * (MicroPython Raw REPL and Arduino AVR STK500v1/v2).
 *
 * Keeps a single active `reader.read()` promise across timeouts so no incoming
 * UART/CDC bytes are ever lost between calls, and guarantees reader/writer lock
 * release plus port close in `close()`.
 */
export class WebSerialByteSession {
  private readonly port: WebSerialPortLike;
  private reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  private writer: WritableStreamDefaultWriter<Uint8Array> | null = null;
  private pendingRead: Promise<ReadableStreamReadResult<Uint8Array>> | null = null;
  private chunks: Uint8Array[] = [];
  private headOffset = 0;
  private bufferedLen = 0;
  private closed = false;

  private constructor(
    port: WebSerialPortLike,
    reader: ReadableStreamDefaultReader<Uint8Array>,
    writer: WritableStreamDefaultWriter<Uint8Array>,
  ) {
    this.port = port;
    this.reader = reader;
    this.writer = writer;
  }

  public static async open(
    port: WebSerialPortLike,
    baudRate: number,
  ): Promise<WebSerialByteSession> {
    if (typeof port.open !== 'function') {
      throw new Error('Selected Web Serial port does not expose open().');
    }
    try {
      await port.open({ baudRate });
    } catch (err: unknown) {
      const name =
        err && typeof err === 'object' && 'name' in err
          ? String((err as { name?: unknown }).name)
          : '';
      if (name === 'InvalidStateError' && typeof port.close === 'function') {
        await port.close().catch(() => {});
        await sleepAbortable(120);
        await port.open({ baudRate });
      } else {
        throw err;
      }
    }

    if (!port.readable || !port.writable) {
      await port.close?.().catch(() => {});
      throw new Error('Web Serial port opened without readable/writable byte streams.');
    }

    const reader = port.readable.getReader();
    const writer = port.writable.getWriter();
    return new WebSerialByteSession(port, reader, writer);
  }

  public async setSignals(signals: {
    dataTerminalReady?: boolean;
    requestToSend?: boolean;
    break?: boolean;
  }): Promise<void> {
    if (this.closed || typeof this.port.setSignals !== 'function') return;
    await this.port.setSignals(signals);
  }

  public async write(bytes: Uint8Array): Promise<void> {
    if (this.closed || !this.writer) {
      throw new Error('Serial byte session is closed.');
    }
    await this.writer.write(bytes);
  }

  public async writeAscii(text: string): Promise<void> {
    await this.write(asciiEncoder.encode(text));
  }

  private pushChunk(chunk: Uint8Array): void {
    if (chunk.byteLength === 0) return;
    this.chunks.push(chunk);
    this.bufferedLen += chunk.byteLength;
  }

  private takeBytes(count: number): Uint8Array {
    const out = new Uint8Array(count);
    let written = 0;
    while (written < count && this.chunks.length > 0) {
      const head = this.chunks[0];
      const avail = head.byteLength - this.headOffset;
      const toCopy = Math.min(avail, count - written);
      out.set(head.subarray(this.headOffset, this.headOffset + toCopy), written);
      written += toCopy;
      this.headOffset += toCopy;
      this.bufferedLen -= toCopy;
      if (this.headOffset >= head.byteLength) {
        this.chunks.shift();
        this.headOffset = 0;
      }
    }
    return out;
  }

  private takeAllBuffered(): Uint8Array {
    if (this.bufferedLen === 0) return new Uint8Array(0);
    return this.takeBytes(this.bufferedLen);
  }

  private peekAllBuffered(): Uint8Array {
    const out = new Uint8Array(this.bufferedLen);
    let pos = 0;
    for (let i = 0; i < this.chunks.length; i++) {
      const slice = i === 0 ? this.chunks[i].subarray(this.headOffset) : this.chunks[i];
      out.set(slice, pos);
      pos += slice.byteLength;
    }
    return out;
  }

  private async pullNextChunk(
    deadlineMs: number,
    signal?: AbortSignal,
  ): Promise<'chunk' | 'eof' | 'timeout'> {
    if (this.closed || !this.reader) return 'eof';
    throwIfAborted(signal);

    const remaining = deadlineMs - Date.now();
    if (remaining <= 0) return 'timeout';

    if (!this.pendingRead) {
      this.pendingRead = this.reader.read();
    }

    const readPromise = this.pendingRead;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let onAbort: (() => void) | null = null;

    try {
      const outcome = await new Promise<
        | { kind: 'read'; result: ReadableStreamReadResult<Uint8Array> }
        | { kind: 'timeout' }
        | { kind: 'abort' }
      >((resolve, reject) => {
        if (signal?.aborted) {
          resolve({ kind: 'abort' });
          return;
        }
        timer = setTimeout(() => resolve({ kind: 'timeout' }), remaining);
        if (signal) {
          onAbort = () => resolve({ kind: 'abort' });
          signal.addEventListener('abort', onAbort, { once: true });
        }
        readPromise.then(
          (result) => resolve({ kind: 'read', result }),
          (err) => reject(err),
        );
      });

      if (outcome.kind === 'abort') {
        throw createAbortError();
      }
      if (outcome.kind === 'timeout') {
        return 'timeout';
      }

      this.pendingRead = null;
      if (outcome.result.done) {
        return 'eof';
      }
      if (outcome.result.value && outcome.result.value.byteLength > 0) {
        this.pushChunk(outcome.result.value);
      }
      return 'chunk';
    } finally {
      if (timer !== null) clearTimeout(timer);
      if (signal && onAbort) {
        signal.removeEventListener('abort', onAbort);
      }
    }
  }

  public async readExact(
    count: number,
    timeoutMs: number,
    signal?: AbortSignal,
  ): Promise<Uint8Array> {
    if (count <= 0) return new Uint8Array(0);
    const deadline = Date.now() + Math.max(1, timeoutMs);
    while (this.bufferedLen < count) {
      const status = await this.pullNextChunk(deadline, signal);
      if (status === 'timeout') {
        throw new Error(
          `Serial read timeout after ${timeoutMs} ms (expected ${count} B, got ${this.bufferedLen} B).`,
        );
      }
      if (status === 'eof') {
        throw new Error(
          `Serial port closed unexpectedly (expected ${count} B, got ${this.bufferedLen} B).`,
        );
      }
    }
    return this.takeBytes(count);
  }

  public async readUntil(
    pattern: Uint8Array,
    timeoutMs: number,
    maxBytes = 65_536,
    signal?: AbortSignal,
  ): Promise<Uint8Array> {
    const deadline = Date.now() + Math.max(1, timeoutMs);
    let scanStart = 0;

    while (true) {
      if (this.bufferedLen >= pattern.length) {
        const snapshot = this.peekAllBuffered();
        const found = findPatternIndex(snapshot, pattern, scanStart);
        if (found !== -1) {
          return this.takeBytes(found + pattern.length);
        }
        if (snapshot.byteLength > maxBytes) {
          // Keep bounded tail to prevent unbounded memory growth on noisy streams
          const drop = snapshot.byteLength - maxBytes;
          this.takeBytes(drop);
        }
        scanStart = Math.max(0, this.bufferedLen - pattern.length);
      }

      const status = await this.pullNextChunk(deadline, signal);
      if (status === 'timeout') {
        const tailPreview = this.peekAllBuffered().slice(-80);
        const ascii = Array.from(tailPreview)
          .map((b) => (b >= 0x20 && b <= 0x7e ? String.fromCharCode(b) : `\\x${b.toString(16).padStart(2, '0')}`))
          .join('');
        throw new Error(
          `Timed out waiting for device response after ${timeoutMs} ms${ascii ? ` (last RX: "${ascii}")` : ''}.`,
        );
      }
      if (status === 'eof') {
        throw new Error('Serial stream ended while waiting for device response.');
      }
    }
  }

  public async drain(durationMs: number, signal?: AbortSignal): Promise<Uint8Array> {
    const collected: Uint8Array[] = [];
    const existing = this.takeAllBuffered();
    if (existing.byteLength > 0) collected.push(existing);

    const deadline = Date.now() + Math.max(0, durationMs);
    while (Date.now() < deadline) {
      const status = await this.pullNextChunk(deadline, signal);
      const batch = this.takeAllBuffered();
      if (batch.byteLength > 0) collected.push(batch);
      if (status === 'timeout' || status === 'eof') break;
    }

    const total = collected.reduce((sum, part) => sum + part.byteLength, 0);
    const merged = new Uint8Array(total);
    let offset = 0;
    for (const part of collected) {
      merged.set(part, offset);
      offset += part.byteLength;
    }
    return merged;
  }

  public async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;

    const reader = this.reader;
    const writer = this.writer;
    this.reader = null;
    this.writer = null;
    this.pendingRead = null;

    if (reader) {
      try {
        await reader.cancel();
      } catch {
        // Ignore stream cancel errors during teardown
      }
      try {
        reader.releaseLock();
      } catch {
        // Ignore already-released lock
      }
    }

    if (writer) {
      try {
        writer.releaseLock();
      } catch {
        // Ignore already-released lock
      }
    }

    if (typeof this.port.close === 'function') {
      await this.port.close().catch(() => {});
    }
  }
}
