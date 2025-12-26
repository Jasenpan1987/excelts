/**
 * Native Stream Implementation - Browser
 *
 * Uses Web Streams API (ReadableStream, WritableStream, TransformStream)
 * for true native streaming in browsers.
 *
 * Supported browsers:
 * - Chrome >= 89
 * - Firefox >= 102
 * - Safari >= 14.1
 * - Edge >= 89
 */

import type {
  TransformStreamOptions,
  ReadableStreamOptions,
  WritableStreamOptions,
  DuplexStreamOptions,
  PullStreamOptions,
  BufferedStreamOptions,
  DataChunk
} from "./types.js";

// =============================================================================
// EventEmitter Implementation for Browser
// =============================================================================

type EventListener = (...args: any[]) => void;

/**
 * Browser-compatible EventEmitter
 */
export class EventEmitter {
  private _listeners: Map<string, EventListener[]> = new Map();
  private _maxListeners: number = 10;

  on(event: string, listener: EventListener): this {
    if (!this._listeners.has(event)) {
      this._listeners.set(event, []);
    }
    this._listeners.get(event)!.push(listener);
    return this;
  }

  once(event: string, listener: EventListener): this {
    const onceWrapper = (...args: any[]): void => {
      this.off(event, onceWrapper);
      listener.apply(this, args);
    };
    (onceWrapper as any).listener = listener;
    return this.on(event, onceWrapper);
  }

  off(event: string, listener: EventListener): this {
    const listeners = this._listeners.get(event);
    if (listeners) {
      const index = listeners.findIndex(l => l === listener || (l as any).listener === listener);
      if (index !== -1) {
        listeners.splice(index, 1);
      }
    }
    return this;
  }

  emit(event: string, ...args: any[]): boolean {
    const listeners = this._listeners.get(event);
    if (listeners && listeners.length > 0) {
      for (const listener of [...listeners]) {
        try {
          listener.apply(this, args);
        } catch (err) {
          if (event !== "error") {
            this.emit("error", err);
          }
        }
      }
      return true;
    }
    return false;
  }

  removeAllListeners(event?: string): this {
    if (event) {
      this._listeners.delete(event);
    } else {
      this._listeners.clear();
    }
    return this;
  }

  listenerCount(event: string): number {
    return this._listeners.get(event)?.length ?? 0;
  }

  setMaxListeners(n: number): this {
    this._maxListeners = n;
    return this;
  }

  getMaxListeners(): number {
    return this._maxListeners;
  }
}

// =============================================================================
// Readable Stream Wrapper
// =============================================================================

/**
 * A wrapper around Web ReadableStream that provides Node.js-like API
 */
export class Readable<T = Uint8Array> extends EventEmitter {
  private _stream: ReadableStream<T>;
  private _reader: ReadableStreamDefaultReader<T> | null = null;
  private _buffer: T[] = [];
  private _reading: boolean = false;
  private _ended: boolean = false;
  private _destroyed: boolean = false;
  private _paused: boolean = true;
  private _flowing: boolean = false;
  private _pipeTo: Writable<T>[] = [];
  readonly objectMode: boolean;

  constructor(options?: ReadableStreamOptions & { stream?: ReadableStream<T> }) {
    super();
    this.objectMode = options?.objectMode ?? false;

    if (options?.stream) {
      this._stream = options.stream;
    } else {
      // Create a controllable stream
      let controller: ReadableStreamDefaultController<T>;
      this._stream = new ReadableStream<T>({
        start: ctrl => {
          controller = ctrl;
        },
        pull: async () => {
          // Signal that more data can be pushed
          this.emit("drain");
        },
        cancel: reason => {
          this._ended = true;
          this.emit("close");
        }
      });

      // Expose controller for push/end
      (this as any)._controller = controller!;
    }
  }

  /**
   * Push data to the stream (when using controllable stream)
   */
  push(chunk: T | null): boolean {
    if (this._destroyed) {
      return false;
    }

    const controller = (this as any)._controller as ReadableStreamDefaultController<T> | undefined;

    if (chunk === null) {
      this._ended = true;
      if (controller) {
        controller.close();
      }
      this.emit("end");
      return false;
    }

    if (controller) {
      controller.enqueue(chunk);
    } else {
      this._buffer.push(chunk);
    }

    if (this._flowing) {
      this.emit("data", chunk);
    }

    return true;
  }

  /**
   * Read data from the stream
   */
  read(size?: number): T | null {
    if (this._buffer.length > 0) {
      if (this.objectMode || size === undefined) {
        return this._buffer.shift()!;
      }
      // For binary mode, handle size
      // This is simplified - real implementation would handle partial reads
      return this._buffer.shift()!;
    }
    return null;
  }

  /**
   * Pause the stream
   */
  pause(): this {
    this._paused = true;
    this._flowing = false;
    return this;
  }

  /**
   * Resume the stream
   */
  resume(): this {
    this._paused = false;
    this._flowing = true;
    this._startReading();
    return this;
  }

  /**
   * Check if paused
   */
  isPaused(): boolean {
    return this._paused;
  }

  /**
   * Pipe to a writable stream or transform stream
   */
  pipe<W extends Writable<T> | Transform<T, any>>(destination: W): W {
    // Get the actual writable target
    const target: Writable<T> =
      destination instanceof Transform ? destination._writable : (destination as Writable<T>);

    this._pipeTo.push(target);

    this.on("data", chunk => {
      const canWrite = target.write(chunk);
      if (!canWrite) {
        this.pause();
        target.once("drain", () => this.resume());
      }
    });

    this.once("end", () => {
      target.end();
    });

    this.once("error", err => {
      target.destroy(err);
    });

    this.resume();
    return destination;
  }

  /**
   * Unpipe from destination
   */
  unpipe(destination?: Writable<T>): this {
    if (destination) {
      const idx = this._pipeTo.indexOf(destination);
      if (idx !== -1) {
        this._pipeTo.splice(idx, 1);
      }
    } else {
      this._pipeTo = [];
    }
    return this;
  }

  /**
   * Destroy the stream
   */
  destroy(error?: Error): void {
    if (this._destroyed) {
      return;
    }

    this._destroyed = true;
    this._ended = true;

    if (this._reader) {
      this._reader.cancel().catch(() => {});
    }

    if (error) {
      this.emit("error", error);
    }

    this.emit("close");
  }

  /**
   * Get the underlying Web ReadableStream
   */
  get webStream(): ReadableStream<T> {
    return this._stream;
  }

  get readable(): boolean {
    return !this._destroyed && !this._ended;
  }

  get readableEnded(): boolean {
    return this._ended;
  }

  get readableLength(): number {
    return this._buffer.length;
  }

  private async _startReading(): Promise<void> {
    if (this._reading || this._destroyed || !this._flowing) {
      return;
    }

    this._reading = true;

    try {
      if (!this._reader) {
        this._reader = this._stream.getReader();
      }

      while (this._flowing && !this._destroyed) {
        const { done, value } = await this._reader.read();

        if (done) {
          this._ended = true;
          this.emit("end");
          break;
        }

        if (value !== undefined) {
          this._buffer.push(value);
          this.emit("data", value);

          for (const dest of this._pipeTo) {
            dest.write(value);
          }
        }
      }
    } catch (err) {
      this.emit("error", err);
    } finally {
      this._reading = false;
    }
  }

  /**
   * Async iterator support
   */
  async *[Symbol.asyncIterator](): AsyncIterableIterator<T> {
    if (!this._reader) {
      this._reader = this._stream.getReader();
    }

    try {
      while (true) {
        const { done, value } = await this._reader.read();
        if (done) {
          break;
        }
        yield value;
      }
    } finally {
      this._reader.releaseLock();
    }
  }
}

// =============================================================================
// Writable Stream Wrapper
// =============================================================================

/**
 * A wrapper around Web WritableStream that provides Node.js-like API
 */
export class Writable<T = Uint8Array> extends EventEmitter {
  private _stream: WritableStream<T>;
  private _writer: WritableStreamDefaultWriter<T> | null = null;
  private _ended: boolean = false;
  private _finished: boolean = false;
  private _destroyed: boolean = false;
  readonly objectMode: boolean;

  constructor(options?: WritableStreamOptions & { stream?: WritableStream<T> }) {
    super();
    this.objectMode = options?.objectMode ?? false;

    if (options?.stream) {
      this._stream = options.stream;
    } else {
      // Create a controllable stream
      this._stream = new WritableStream<T>({
        write: async chunk => {
          // Override this in subclasses
          (this as any)._write?.(chunk);
        },
        close: () => {
          this._finished = true;
          this.emit("finish");
        },
        abort: reason => {
          this.emit("error", reason);
        }
      });
    }
  }

  /**
   * Write data to the stream
   */
  write(chunk: T, callback?: (error?: Error | null) => void): boolean;
  write(chunk: T, encoding?: string, callback?: (error?: Error | null) => void): boolean;
  write(
    chunk: T,
    encodingOrCallback?: string | ((error?: Error | null) => void),
    callback?: (error?: Error | null) => void
  ): boolean {
    if (this._destroyed || this._ended) {
      const err = new Error("Cannot write after stream destroyed/ended");
      if (callback) {
        callback(err);
      } else if (typeof encodingOrCallback === "function") {
        {
          encodingOrCallback(err);
        }
      }
      return false;
    }

    const cb = typeof encodingOrCallback === "function" ? encodingOrCallback : callback;

    this._getWriter()
      .write(chunk)
      .then(() => {
        this.emit("drain");
        cb?.(null);
      })
      .catch(err => {
        this.emit("error", err);
        cb?.(err);
      });

    return true;
  }

  /**
   * End the stream
   */
  end(callback?: () => void): this;
  end(chunk: T, callback?: () => void): this;
  end(chunk: T, encoding?: string, callback?: () => void): this;
  end(
    chunkOrCallback?: T | (() => void),
    encodingOrCallback?: string | (() => void),
    callback?: () => void
  ): this {
    if (this._ended) {
      return this;
    }

    this._ended = true;

    const chunk = typeof chunkOrCallback !== "function" ? chunkOrCallback : undefined;
    const cb: (() => void) | undefined =
      typeof chunkOrCallback === "function"
        ? (chunkOrCallback as () => void)
        : typeof encodingOrCallback === "function"
          ? (encodingOrCallback as () => void)
          : callback;

    const finish = async (): Promise<void> => {
      try {
        if (chunk !== undefined) {
          await this._getWriter().write(chunk);
        }
        await this._getWriter().close();
        this._finished = true;
        this.emit("finish");
        if (cb) {
          cb();
        }
      } catch (err) {
        this.emit("error", err);
      }
    };

    finish();
    return this;
  }

  /**
   * Destroy the stream
   */
  destroy(error?: Error): void {
    if (this._destroyed) {
      return;
    }

    this._destroyed = true;
    this._ended = true;

    if (this._writer) {
      this._writer.abort(error).catch(() => {});
    }

    if (error) {
      this.emit("error", error);
    }

    this.emit("close");
  }

  /**
   * Get the underlying Web WritableStream
   */
  get webStream(): WritableStream<T> {
    return this._stream;
  }

  get writable(): boolean {
    return !this._destroyed && !this._ended;
  }

  get writableEnded(): boolean {
    return this._ended;
  }

  get writableFinished(): boolean {
    return this._finished;
  }

  get writableLength(): number {
    return 0; // Web Streams don't expose this
  }

  private _getWriter(): WritableStreamDefaultWriter<T> {
    if (!this._writer) {
      this._writer = this._stream.getWriter();
    }
    return this._writer;
  }
}

// =============================================================================
// Transform Stream Wrapper
// =============================================================================

/**
 * A wrapper around Web TransformStream that provides Node.js-like API
 */
export class Transform<TInput = Uint8Array, TOutput = Uint8Array> extends EventEmitter {
  private _stream: TransformStream<TInput, TOutput>;
  /** @internal - for pipe() support */
  readonly _readable: Readable<TOutput>;
  /** @internal - for pipe() support */
  readonly _writable: Writable<TInput>;
  readonly objectMode: boolean;

  constructor(
    options?: TransformStreamOptions & {
      transform?: (chunk: TInput) => TOutput | Promise<TOutput>;
      flush?: () => TOutput | void | Promise<TOutput | void>;
    }
  ) {
    super();
    this.objectMode = options?.objectMode ?? false;

    const transformFn = options?.transform ?? ((chunk: TInput) => chunk as unknown as TOutput);
    const flushFn = options?.flush;

    this._stream = new TransformStream<TInput, TOutput>({
      transform: async (chunk, controller) => {
        try {
          const result = await transformFn(chunk);
          controller.enqueue(result);
          this.emit("data", result);
        } catch (err) {
          controller.error(err);
          this.emit("error", err);
        }
      },
      flush: flushFn
        ? async controller => {
            try {
              const result = await flushFn();
              if (result !== undefined && result !== null) {
                controller.enqueue(result as TOutput);
                this.emit("data", result);
              }
            } catch (err) {
              controller.error(err);
              this.emit("error", err);
            }
          }
        : undefined
    });

    this._readable = new Readable<TOutput>({
      stream: this._stream.readable,
      objectMode: this.objectMode
    });

    this._writable = new Writable<TInput>({
      stream: this._stream.writable,
      objectMode: this.objectMode
    });

    // Forward events
    this._readable.on("end", () => this.emit("end"));
    this._readable.on("error", err => this.emit("error", err));
    this._writable.on("finish", () => this.emit("finish"));
    this._writable.on("drain", () => this.emit("drain"));
  }

  /**
   * Write data to the transform stream
   */
  write(chunk: TInput, callback?: (error?: Error | null) => void): boolean {
    return this._writable.write(chunk, callback);
  }

  /**
   * End the transform stream
   */
  end(chunk?: TInput): this {
    if (chunk !== undefined) {
      this._writable.write(chunk);
    }
    this._writable.end();
    return this;
  }

  /**
   * Read from the transform stream
   */
  read(size?: number): TOutput | null {
    return this._readable.read(size);
  }

  /**
   * Pipe to another stream
   */
  pipe<W extends Writable<TOutput>>(destination: W): W {
    return this._readable.pipe(destination);
  }

  /**
   * Destroy the stream
   */
  destroy(error?: Error): void {
    this._readable.destroy(error);
    this._writable.destroy(error);
  }

  /**
   * Get the underlying Web TransformStream
   */
  get webStream(): TransformStream<TInput, TOutput> {
    return this._stream;
  }

  get readable(): boolean {
    return this._readable.readable;
  }

  get writable(): boolean {
    return this._writable.writable;
  }

  /**
   * Async iterator support
   */
  [Symbol.asyncIterator](): AsyncIterableIterator<TOutput> {
    return this._readable[Symbol.asyncIterator]();
  }
}

// =============================================================================
// Duplex Stream
// =============================================================================

/**
 * A duplex stream that combines readable and writable
 */
export class Duplex<TRead = Uint8Array, TWrite = Uint8Array> extends EventEmitter {
  private _readable: Readable<TRead>;
  private _writable: Writable<TWrite>;

  constructor(options?: DuplexStreamOptions) {
    super();

    this._readable = new Readable<TRead>({
      highWaterMark: options?.readableHighWaterMark,
      objectMode: options?.readableObjectMode
    });

    this._writable = new Writable<TWrite>({
      highWaterMark: options?.writableHighWaterMark,
      objectMode: options?.writableObjectMode
    });

    // Forward events
    this._readable.on("data", chunk => this.emit("data", chunk));
    this._readable.on("end", () => this.emit("end"));
    this._readable.on("error", err => this.emit("error", err));
    this._writable.on("finish", () => this.emit("finish"));
    this._writable.on("drain", () => this.emit("drain"));
  }

  /**
   * Push data to readable side
   */
  push(chunk: TRead | null): boolean {
    return this._readable.push(chunk);
  }

  /**
   * Read from readable side
   */
  read(size?: number): TRead | null {
    return this._readable.read(size);
  }

  /**
   * Write to writable side
   */
  write(chunk: TWrite, callback?: (error?: Error | null) => void): boolean {
    return this._writable.write(chunk, callback);
  }

  /**
   * End writable side
   */
  end(chunk?: TWrite): this {
    if (chunk !== undefined) {
      this._writable.write(chunk);
    }
    this._writable.end();
    return this;
  }

  /**
   * Pipe readable side to destination
   */
  pipe<W extends Writable<TRead> | Transform<TRead, any>>(destination: W): W {
    if (destination instanceof Transform) {
      return this._readable.pipe(destination._writable) as unknown as W;
    }
    return this._readable.pipe(destination as Writable<TRead>) as W;
  }

  /**
   * Destroy both sides
   */
  destroy(error?: Error): void {
    this._readable.destroy(error);
    this._writable.destroy(error);
  }

  get readable(): boolean {
    return this._readable.readable;
  }

  get writable(): boolean {
    return this._writable.writable;
  }

  /**
   * Async iterator support
   */
  [Symbol.asyncIterator](): AsyncIterableIterator<TRead> {
    return this._readable[Symbol.asyncIterator]();
  }
}

// =============================================================================
// PassThrough Stream
// =============================================================================

/**
 * A passthrough stream that passes data through unchanged
 */
export class PassThrough<T = Uint8Array> extends Transform<T, T> {
  constructor(options?: TransformStreamOptions) {
    super({
      ...options,
      transform: chunk => chunk
    });
  }
}

// =============================================================================
// Collector Stream
// =============================================================================

/**
 * A writable stream that collects all chunks
 */
export class Collector<T = Uint8Array> extends Writable<T> {
  public chunks: T[] = [];

  constructor(options?: WritableStreamOptions) {
    const collectedChunks: T[] = [];

    super({
      ...options,
      stream: new WritableStream<T>({
        write: chunk => {
          collectedChunks.push(chunk);
        },
        close: () => {
          // Finished
        }
      })
    });

    this.chunks = collectedChunks;
  }

  /**
   * Get all collected data as a single Uint8Array (for binary mode)
   */
  toUint8Array(): Uint8Array {
    if (this.chunks.length === 0) {
      return new Uint8Array(0);
    }

    // If chunks are Uint8Arrays, concatenate them
    if (this.chunks[0] instanceof Uint8Array) {
      return concatUint8Arrays(this.chunks as Uint8Array[]);
    }

    throw new Error("Collector contains non-binary data");
  }

  /**
   * Get all collected data as a string
   */
  override toString(): string {
    if (this.chunks.length === 0) {
      return "";
    }

    if (typeof this.chunks[0] === "string") {
      return (this.chunks as string[]).join("");
    }

    return new TextDecoder().decode(this.toUint8Array());
  }

  get isFinished(): boolean {
    // Use inherited writable property
    return this.writableFinished;
  }
}

// =============================================================================
// Pull Stream
// =============================================================================

/**
 * A stream that allows pulling data from internal buffer with pattern matching
 */
export class PullStream extends EventEmitter {
  protected buffer: Uint8Array;
  protected _finished: boolean = false;
  protected _match?: number;
  private _destroyed: boolean = false;
  __emittedError?: Error;

  constructor(_options?: PullStreamOptions) {
    super();
    this.buffer = new Uint8Array(0);
  }

  /**
   * Write data to the stream
   */
  write(chunk: Uint8Array): boolean {
    if (this._destroyed) {
      this.emit("error", new Error("Cannot write to destroyed stream"));
      return false;
    }

    this.buffer = concatUint8Arrays([this.buffer, chunk]);
    this.emit("chunk");
    return true;
  }

  /**
   * Signal end of input
   */
  end(chunk?: Uint8Array): void {
    if (chunk !== undefined) {
      this.write(chunk);
    }
    this._finished = true;
    this.emit("chunk");
    this.emit("finish");
    this.emit("end");
  }

  /**
   * Destroy the stream
   */
  destroy(error?: Error): void {
    if (this._destroyed) {
      return;
    }

    this._destroyed = true;
    this.buffer = new Uint8Array(0);

    if (error) {
      this.emit("error", error);
    }

    this.emit("close");
  }

  /**
   * Pull exactly N bytes from buffer
   */
  pull(size: number): Promise<Uint8Array>;
  pull(pattern: Uint8Array, includePattern?: boolean): Promise<Uint8Array>;
  pull(sizeOrPattern: number | Uint8Array, includePattern?: boolean): Promise<Uint8Array> {
    if (typeof sizeOrPattern === "number") {
      return this._pullSize(sizeOrPattern);
    }
    return this._pullPattern(sizeOrPattern, includePattern ?? false);
  }

  private _pullSize(size: number): Promise<Uint8Array> {
    return new Promise((resolve, reject) => {
      const tryPull = (): void => {
        if (this._destroyed) {
          reject(new Error("Stream destroyed"));
          return;
        }

        if (this.buffer.length >= size) {
          const result = this.buffer.slice(0, size);
          this.buffer = this.buffer.slice(size);
          resolve(result);
          return;
        }

        if (this._finished) {
          const result = this.buffer.slice();
          this.buffer = new Uint8Array(0);
          resolve(result);
          return;
        }

        this.once("chunk", tryPull);
      };

      tryPull();
    });
  }

  private _pullPattern(pattern: Uint8Array, includePattern: boolean): Promise<Uint8Array> {
    return new Promise((resolve, reject) => {
      const tryPull = (): void => {
        if (this._destroyed) {
          reject(new Error("Stream destroyed"));
          return;
        }

        const matchIndex = uint8ArrayIndexOf(this.buffer, pattern);

        if (matchIndex !== -1) {
          this._match = matchIndex;

          let endIndex = matchIndex;
          if (includePattern) {
            endIndex += pattern.length;
          }

          const result = this.buffer.slice(0, endIndex);
          this.buffer = this.buffer.slice(includePattern ? endIndex : matchIndex + pattern.length);
          resolve(result);
          return;
        }

        if (this._finished) {
          const result = this.buffer.slice();
          this.buffer = new Uint8Array(0);
          resolve(result);
          return;
        }

        this.once("chunk", tryPull);
      };

      tryPull();
    });
  }

  /**
   * Create a readable stream that reads until EOF pattern or size
   */
  stream(eof: number | Uint8Array): Readable<Uint8Array> {
    let remaining = typeof eof === "number" ? eof : Infinity;
    const pattern = typeof eof === "number" ? null : eof;

    const readable = new Readable<Uint8Array>();

    const processData = async (): Promise<void> => {
      try {
        while (remaining > 0 && !this._destroyed) {
          if (pattern) {
            const matchIndex = uint8ArrayIndexOf(this.buffer, pattern);
            if (matchIndex !== -1) {
              if (matchIndex > 0) {
                const chunk = this.buffer.slice(0, matchIndex);
                this.buffer = this.buffer.slice(matchIndex);
                readable.push(chunk);
              }
              remaining = 0;
              readable.push(null);
              return;
            }

            const safeLength = Math.max(0, this.buffer.length - pattern.length + 1);
            if (safeLength > 0) {
              const chunk = this.buffer.slice(0, safeLength);
              this.buffer = this.buffer.slice(safeLength);
              readable.push(chunk);
              continue;
            }

            if (this._finished) {
              const chunk = this.buffer;
              this.buffer = new Uint8Array(0);
              if (chunk.length > 0) {
                readable.push(chunk);
              }
              readable.push(null);
              return;
            }

            await new Promise<void>(resolve => this.once("chunk", resolve));
          } else {
            if (this.buffer.length > 0) {
              const toRead = Math.min(remaining, this.buffer.length);
              const chunk = this.buffer.slice(0, toRead);
              this.buffer = this.buffer.slice(toRead);
              remaining -= toRead;
              readable.push(chunk);
              continue;
            }

            if (this._finished) {
              readable.push(null);
              return;
            }

            await new Promise<void>(resolve => this.once("chunk", resolve));
          }
        }

        readable.push(null);
      } catch (err) {
        readable.destroy(err as Error);
      }
    };

    processData();
    return readable;
  }

  /**
   * Get the match position from last pattern match
   */
  get matchPosition(): number | undefined {
    return this._match;
  }

  /**
   * Get remaining buffer length
   */
  get length(): number {
    return this.buffer.length;
  }

  /**
   * Check if stream is finished
   */
  get isFinished(): boolean {
    return this._finished;
  }
}

// =============================================================================
// Buffered Stream
// =============================================================================

/**
 * String chunk implementation
 */
export class StringChunk implements DataChunk {
  private _data: string;
  private _buffer?: Uint8Array;
  private _encoder = new TextEncoder();

  constructor(data: string) {
    this._data = data;
  }

  get length(): number {
    return this.toUint8Array().length;
  }

  copy(target: Uint8Array, targetOffset: number, offset: number, length: number): number {
    const source = this.toUint8Array();
    const copyLength = Math.min(length, source.length - offset);
    target.set(source.subarray(offset, offset + copyLength), targetOffset);
    return copyLength;
  }

  toUint8Array(): Uint8Array {
    if (!this._buffer) {
      this._buffer = this._encoder.encode(this._data);
    }
    return this._buffer;
  }
}

/**
 * Uint8Array chunk implementation
 */
export class BufferChunk implements DataChunk {
  private _data: Uint8Array;

  constructor(data: Uint8Array) {
    this._data = data;
  }

  get length(): number {
    return this._data.length;
  }

  copy(target: Uint8Array, targetOffset: number, offset: number, length: number): number {
    const copyLength = Math.min(length, this._data.length - offset);
    target.set(this._data.subarray(offset, offset + copyLength), targetOffset);
    return copyLength;
  }

  toUint8Array(): Uint8Array {
    return this._data;
  }
}

/**
 * Buffered stream with efficient chunk management
 */
export class BufferedStream extends Duplex<Uint8Array, Uint8Array | string> {
  private _chunks: DataChunk[] = [];
  private _batchSize: number;

  constructor(options?: BufferedStreamOptions) {
    super({
      readableHighWaterMark: options?.batchSize,
      writableHighWaterMark: options?.batchSize
    });
    this._batchSize = options?.batchSize ?? 16384;
  }

  override write(chunk: Uint8Array | string, callback?: (error?: Error | null) => void): boolean {
    const dataChunk = typeof chunk === "string" ? new StringChunk(chunk) : new BufferChunk(chunk);

    this._chunks.push(dataChunk);
    this.push(dataChunk.toUint8Array());

    callback?.();
    return true;
  }

  /**
   * Get all buffered data as a single Uint8Array
   */
  toUint8Array(): Uint8Array {
    const arrays = this._chunks.map(c => c.toUint8Array());
    return concatUint8Arrays(arrays);
  }

  /**
   * Get total buffered length
   */
  get bufferedLength(): number {
    return this._chunks.reduce((sum, c) => sum + c.length, 0);
  }
}

// =============================================================================
// Stream Creation Functions
// =============================================================================

/**
 * Create a readable stream from an array
 */
export function createReadableFromArray<T>(
  data: T[],
  options?: ReadableStreamOptions
): Readable<T> {
  let index = 0;
  const readable = new Readable<T>({ ...options, objectMode: true });

  const pushData = (): void => {
    while (index < data.length) {
      if (!readable.push(data[index++])) {
        break;
      }
    }
    if (index >= data.length) {
      readable.push(null);
    }
  };

  // Start pushing data on next tick
  queueMicrotask(pushData);

  return readable;
}

/**
 * Create a transform stream from a transform function
 */
export function createTransform<TInput = Uint8Array, TOutput = Uint8Array>(
  transformFn: (chunk: TInput) => TOutput | Promise<TOutput>,
  options?: TransformStreamOptions & {
    flush?: () => TOutput | void | Promise<TOutput | void>;
  }
): Transform<TInput, TOutput> {
  return new Transform<TInput, TOutput>({
    ...options,
    transform: transformFn,
    flush: options?.flush
  });
}

/**
 * Create a collector stream
 */
export function createCollector<T = Uint8Array>(options?: WritableStreamOptions): Collector<T> {
  return new Collector<T>(options);
}

/**
 * Create a passthrough stream
 */
export function createPassThrough(options?: TransformStreamOptions): PassThrough {
  return new PassThrough(options);
}

/**
 * Create a pull stream
 */
export function createPullStream(options?: PullStreamOptions): PullStream {
  return new PullStream(options);
}

/**
 * Create a buffered stream
 */
export function createBufferedStream(options?: BufferedStreamOptions): BufferedStream {
  return new BufferedStream(options);
}

// =============================================================================
// Pipeline
// =============================================================================

/**
 * Pipeline streams together
 */
export async function pipeline<T>(
  ...streams: Array<Readable<any> | Transform<any, any> | Writable<any>>
): Promise<void> {
  if (streams.length < 2) {
    throw new Error("Pipeline requires at least 2 streams");
  }

  const source = streams[0] as Readable<T>;
  const destination = streams[streams.length - 1] as Writable<any>;
  const transforms = streams.slice(1, -1) as Transform<any, any>[];

  return new Promise((resolve, reject) => {
    // Chain the streams
    let current: Readable<any> = source;
    for (const transform of transforms) {
      (current as Readable<any>).pipe(transform);
      current = transform._readable;
    }
    (current as Readable<any>).pipe(destination);

    // Handle completion
    destination.on("finish", resolve);
    destination.on("error", reject);
    source.on("error", reject);
    for (const transform of transforms) {
      transform.on("error", reject);
    }
  });
}

/**
 * Wait for a stream to finish
 */
export function finished(
  stream: Readable<any> | Writable<any> | Transform<any, any>
): Promise<void> {
  return new Promise((resolve, reject) => {
    stream.on("finish", resolve);
    stream.on("end", resolve);
    stream.on("error", reject);
    stream.on("close", resolve);
  });
}

// =============================================================================
// Utility Functions
// =============================================================================

/**
 * Convert a stream to a promise that resolves when finished
 */
export async function streamToPromise(stream: Readable<any> | Writable<any>): Promise<void> {
  return finished(stream);
}

/**
 * Collect all data from a readable stream into a Uint8Array
 */
export async function streamToUint8Array(stream: Readable<Uint8Array>): Promise<Uint8Array> {
  const chunks: Uint8Array[] = [];

  for await (const chunk of stream) {
    chunks.push(chunk);
  }

  return concatUint8Arrays(chunks);
}

/**
 * Collect all data from a readable stream into a string
 */
export async function streamToString(
  stream: Readable<Uint8Array>,
  encoding?: string
): Promise<string> {
  const buffer = await streamToUint8Array(stream);
  const decoder = encoding ? new TextDecoder(encoding) : new TextDecoder();
  return decoder.decode(buffer);
}

/**
 * Drain a stream (consume all data without processing)
 */
export async function drainStream(stream: Readable<any>): Promise<void> {
  for await (const _chunk of stream) {
    // Consume data
  }
}

/**
 * Find pattern in Uint8Array
 */
export function uint8ArrayIndexOf(haystack: Uint8Array, needle: Uint8Array, start = 0): number {
  if (needle.length === 0) {
    return start;
  }
  if (needle.length > haystack.length) {
    return -1;
  }

  outer: for (let i = start; i <= haystack.length - needle.length; i++) {
    for (let j = 0; j < needle.length; j++) {
      if (haystack[i + j] !== needle[j]) {
        continue outer;
      }
    }
    return i;
  }

  return -1;
}

/**
 * Concatenate multiple Uint8Arrays
 */
export function concatUint8Arrays(arrays: Uint8Array[]): Uint8Array {
  if (arrays.length === 0) {
    return new Uint8Array(0);
  }
  if (arrays.length === 1) {
    return arrays[0];
  }

  const totalLength = arrays.reduce((sum, arr) => sum + arr.length, 0);
  const result = new Uint8Array(totalLength);
  let offset = 0;
  for (const arr of arrays) {
    result.set(arr, offset);
    offset += arr.length;
  }
  return result;
}

// =============================================================================
// Type Guards
// =============================================================================

/**
 * Check if an object is a readable stream
 */
export function isReadable(obj: any): obj is Readable {
  return (
    obj instanceof Readable ||
    (obj && typeof obj.read === "function" && typeof obj.pipe === "function")
  );
}

/**
 * Check if an object is a writable stream
 */
export function isWritable(obj: any): obj is Writable {
  return (
    obj instanceof Writable ||
    (obj && typeof obj.write === "function" && typeof obj.end === "function")
  );
}

/**
 * Check if an object is a transform stream
 */
export function isTransform(obj: any): obj is Transform {
  return obj instanceof Transform || (isReadable(obj) && isWritable(obj));
}

/**
 * Check if an object is a duplex stream
 */
export function isDuplex(obj: any): obj is Duplex {
  return obj instanceof Duplex || (isReadable(obj) && isWritable(obj));
}

/**
 * Check if an object is any kind of stream
 */
export function isStream(obj: any): boolean {
  return isReadable(obj) || isWritable(obj);
}
