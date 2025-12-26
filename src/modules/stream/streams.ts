/**
 * Native Stream Implementation - Node.js
 *
 * Uses Node.js native stream module for maximum performance.
 * Provides Readable, Writable, Transform, Duplex, and PassThrough streams.
 */

import {
  Readable,
  Writable,
  Transform,
  Duplex,
  PassThrough,
  pipeline as nodePipeline,
  finished as nodeFinished
} from "stream";
import type { TransformCallback as NodeTransformCallback, DuplexOptions } from "stream";
import { promisify } from "util";
import { EventEmitter } from "events";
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
// Re-export native classes with our interfaces
// =============================================================================

export { Readable, Writable, Transform, Duplex, PassThrough, EventEmitter };

// =============================================================================
// Promisified utilities
// =============================================================================

/**
 * Pipeline streams together with proper error handling and cleanup
 * Returns a promise that resolves when the pipeline completes
 */
export const pipeline = promisify(nodePipeline);

/**
 * Wait for a stream to finish
 */
export const finished = promisify(nodeFinished);

// =============================================================================
// Stream Creation Functions
// =============================================================================

/**
 * Create a readable stream from various sources
 */
export function createReadable<_T = Uint8Array>(
  options?: ReadableStreamOptions & {
    read?: (this: Readable, size: number) => void;
    destroy?: (
      this: Readable,
      error: Error | null,
      callback: (error: Error | null) => void
    ) => void;
  }
): Readable {
  return new Readable({
    highWaterMark: options?.highWaterMark,
    objectMode: options?.objectMode,
    read: options?.read,
    destroy: options?.destroy
  });
}

/**
 * Create a readable stream from an async iterable
 */
export function createReadableFromAsyncIterable<T>(
  iterable: AsyncIterable<T>,
  options?: ReadableStreamOptions
): Readable {
  return Readable.from(iterable, {
    highWaterMark: options?.highWaterMark,
    objectMode: options?.objectMode ?? true
  });
}

/**
 * Create a readable stream from an array
 */
export function createReadableFromArray<T>(data: T[], options?: ReadableStreamOptions): Readable {
  let index = 0;
  return new Readable({
    highWaterMark: options?.highWaterMark,
    objectMode: options?.objectMode ?? true,
    read() {
      if (index < data.length) {
        this.push(data[index++]);
      } else {
        this.push(null);
      }
    }
  });
}

/**
 * Create a writable stream
 */
export function createWritable<T = Uint8Array>(
  options?: WritableStreamOptions & {
    write?: (
      this: Writable,
      chunk: T,
      encoding: BufferEncoding,
      callback: (error?: Error | null) => void
    ) => void;
    final?: (this: Writable, callback: (error?: Error | null) => void) => void;
    destroy?: (
      this: Writable,
      error: Error | null,
      callback: (error: Error | null) => void
    ) => void;
  }
): Writable {
  return new Writable({
    highWaterMark: options?.highWaterMark,
    objectMode: options?.objectMode,
    write: options?.write,
    final: options?.final,
    destroy: options?.destroy
  });
}

/**
 * Create a transform stream from a transform function
 */
export function createTransform<TInput = Uint8Array, TOutput = Uint8Array>(
  transformFn: (chunk: TInput, encoding: BufferEncoding) => TOutput | Promise<TOutput>,
  options?: TransformStreamOptions & {
    flush?: () => TOutput | Promise<TOutput> | void;
  }
): Transform {
  return new Transform({
    highWaterMark: options?.highWaterMark,
    objectMode: options?.objectMode,
    transform(chunk: TInput, encoding: BufferEncoding, callback: NodeTransformCallback) {
      try {
        const result = transformFn(chunk, encoding);
        if (result instanceof Promise) {
          result.then(data => callback(null, data)).catch(callback);
        } else {
          callback(null, result);
        }
      } catch (err) {
        callback(err as Error);
      }
    },
    flush: options?.flush
      ? function (callback: NodeTransformCallback) {
          try {
            const result = options.flush!();
            if (result instanceof Promise) {
              result.then(data => callback(null, data)).catch(callback);
            } else if (result !== undefined) {
              callback(null, result);
            } else {
              callback();
            }
          } catch (err) {
            callback(err as Error);
          }
        }
      : undefined
  });
}

/**
 * Create a duplex stream
 */
export function createDuplex<_TRead = Uint8Array, TWrite = Uint8Array>(
  options?: DuplexStreamOptions & {
    read?: (this: Duplex, size: number) => void;
    write?: (
      this: Duplex,
      chunk: TWrite,
      encoding: BufferEncoding,
      callback: (error?: Error | null) => void
    ) => void;
    final?: (this: Duplex, callback: (error?: Error | null) => void) => void;
    destroy?: (this: Duplex, error: Error | null, callback: (error: Error | null) => void) => void;
  }
): Duplex {
  return new Duplex({
    readableHighWaterMark: options?.readableHighWaterMark,
    writableHighWaterMark: options?.writableHighWaterMark,
    readableObjectMode: options?.readableObjectMode,
    writableObjectMode: options?.writableObjectMode,
    read: options?.read,
    write: options?.write,
    final: options?.final,
    destroy: options?.destroy
  });
}

/**
 * Create a passthrough stream
 */
export function createPassThrough(options?: TransformStreamOptions): PassThrough {
  return new PassThrough({
    highWaterMark: options?.highWaterMark,
    objectMode: options?.objectMode
  });
}

// =============================================================================
// Collector Stream - Collects all chunks into an array
// =============================================================================

/**
 * A writable stream that collects all chunks
 */
export class Collector<T = Uint8Array> extends Writable {
  public chunks: T[] = [];

  constructor(options?: WritableStreamOptions) {
    super({
      highWaterMark: options?.highWaterMark,
      objectMode: options?.objectMode ?? true,
      write: (chunk: T, _encoding: BufferEncoding, callback: (error?: Error | null) => void) => {
        this.chunks.push(chunk);
        callback();
      }
    });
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
      const arrays = this.chunks as Uint8Array[];
      const totalLength = arrays.reduce((sum, arr) => sum + arr.length, 0);
      const result = new Uint8Array(totalLength);
      let offset = 0;
      for (const arr of arrays) {
        result.set(arr, offset);
        offset += arr.length;
      }
      return result;
    }

    // If chunks are Buffers, concatenate them
    if (Buffer.isBuffer(this.chunks[0])) {
      return new Uint8Array(Buffer.concat(this.chunks as Buffer[]));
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
}

/**
 * Create a collector stream
 */
export function createCollector<T = Uint8Array>(options?: WritableStreamOptions): Collector<T> {
  return new Collector<T>(options);
}

// =============================================================================
// Pull Stream - Read data on demand with pattern matching
// =============================================================================

/**
 * A stream that allows pulling data from internal buffer with pattern matching
 */
export class PullStream extends Transform {
  protected internalBuffer: Buffer;
  protected _finished: boolean = false;
  protected _match?: number;
  __emittedError?: Error;

  constructor(options?: PullStreamOptions) {
    super({
      highWaterMark: options?.highWaterMark,
      objectMode: options?.objectMode
    });

    this.internalBuffer = Buffer.alloc(0);

    this.on("finish", () => {
      this._finished = true;
    });
  }

  override _transform(
    chunk: Buffer | Uint8Array,
    _encoding: BufferEncoding,
    callback: NodeTransformCallback
  ): void {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    this.internalBuffer = Buffer.concat([this.internalBuffer, buf]);
    this.emit("chunk");
    callback();
  }

  override _flush(callback: NodeTransformCallback): void {
    this._finished = true;
    this.emit("chunk");
    callback();
  }

  /**
   * Pull exactly N bytes from buffer
   */
  pull(size: number): Promise<Buffer>;
  pull(pattern: Buffer, includePattern?: boolean): Promise<Buffer>;
  pull(sizeOrPattern: number | Buffer, includePattern?: boolean): Promise<Buffer> {
    if (typeof sizeOrPattern === "number") {
      return this._pullSize(sizeOrPattern);
    }
    return this._pullPattern(sizeOrPattern, includePattern ?? false);
  }

  private _pullSize(size: number): Promise<Buffer> {
    return new Promise((resolve, reject) => {
      const tryPull = (): void => {
        if (this.destroyed) {
          reject(new Error("Stream destroyed"));
          return;
        }

        if (this.internalBuffer.length >= size) {
          const result = this.internalBuffer.subarray(0, size);
          this.internalBuffer = this.internalBuffer.subarray(size);
          resolve(result);
          return;
        }

        if (this._finished) {
          // Return whatever we have
          const result = this.internalBuffer;
          this.internalBuffer = Buffer.alloc(0);
          resolve(result);
          return;
        }

        // Wait for more data
        this.once("chunk", tryPull);
        this.once("error", reject);
      };

      tryPull();
    });
  }

  private _pullPattern(pattern: Buffer, includePattern: boolean): Promise<Buffer> {
    return new Promise((resolve, reject) => {
      const tryPull = (): void => {
        if (this.destroyed) {
          reject(new Error("Stream destroyed"));
          return;
        }

        const matchIndex = this.internalBuffer.indexOf(pattern);

        if (matchIndex !== -1) {
          this._match = matchIndex;

          let endIndex = matchIndex;
          if (includePattern) {
            endIndex += pattern.length;
          }

          const result = this.internalBuffer.subarray(0, endIndex);
          this.internalBuffer = this.internalBuffer.subarray(
            includePattern ? endIndex : matchIndex + pattern.length
          );
          resolve(result);
          return;
        }

        if (this._finished) {
          // Pattern not found, return everything
          const result = this.internalBuffer;
          this.internalBuffer = Buffer.alloc(0);
          resolve(result);
          return;
        }

        // Wait for more data
        this.once("chunk", tryPull);
        this.once("error", reject);
      };

      tryPull();
    });
  }

  /**
   * Create a readable stream that reads until EOF pattern or size
   */
  stream(eof: number | Buffer): Readable {
    let remaining = typeof eof === "number" ? eof : Infinity;
    const pattern = typeof eof === "number" ? null : eof;
    // Use arrow function to capture 'this' from PullStream
    const getBuffer = (): Buffer => this.internalBuffer;
    const setBuffer = (buf: Buffer): void => {
      this.internalBuffer = buf;
    };
    const isFinished = (): boolean => this._finished;
    const onChunk = (cb: () => void): void => {
      this.once("chunk", cb);
    };

    return new Readable({
      read(this: Readable, size: number) {
        const processRead = async (): Promise<void> => {
          try {
            if (remaining <= 0) {
              this.push(null);
              return;
            }

            const toRead = Math.min(size, remaining);

            if (pattern) {
              // Check for pattern in buffer
              const matchIndex = getBuffer().indexOf(pattern);
              if (matchIndex !== -1) {
                if (matchIndex > 0) {
                  const chunk = getBuffer().subarray(0, matchIndex);
                  setBuffer(getBuffer().subarray(matchIndex));
                  this.push(chunk);
                }
                remaining = 0;
                this.push(null);
                return;
              }

              // If pattern not found, read available data (keeping potential partial match)
              const safeLength = Math.max(0, getBuffer().length - pattern.length + 1);
              if (safeLength > 0) {
                const chunk = getBuffer().subarray(0, safeLength);
                setBuffer(getBuffer().subarray(safeLength));
                this.push(chunk);
                return;
              }

              if (isFinished()) {
                // No more data coming, return everything
                const chunk = getBuffer();
                setBuffer(Buffer.alloc(0));
                if (chunk.length > 0) {
                  this.push(chunk);
                }
                this.push(null);
                return;
              }

              // Wait for more data
              onChunk(() => this.read(size));
            } else {
              // Size-based reading
              if (getBuffer().length > 0) {
                const chunk = getBuffer().subarray(0, Math.min(toRead, getBuffer().length));
                setBuffer(getBuffer().subarray(chunk.length));
                remaining -= chunk.length;
                this.push(chunk);
                return;
              }

              if (isFinished()) {
                this.push(null);
                return;
              }

              // Wait for more data
              onChunk(() => this.read(size));
            }
          } catch (err) {
            this.destroy(err as Error);
          }
        };
        processRead.call(this);
      }
    });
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
    return this.internalBuffer.length;
  }

  /**
   * Check if stream is finished
   */
  get isFinished(): boolean {
    return this._finished;
  }
}

/**
 * Create a pull stream
 */
export function createPullStream(options?: PullStreamOptions): PullStream {
  return new PullStream(options);
}

// =============================================================================
// Buffered Stream - Efficient chunk management
// =============================================================================

/**
 * String chunk implementation
 */
export class StringChunk implements DataChunk {
  private _data: string;
  private _buffer?: Buffer;

  constructor(data: string) {
    this._data = data;
  }

  get length(): number {
    return this._toBuffer().length;
  }

  copy(target: Uint8Array, targetOffset: number, offset: number, length: number): number {
    const source = this._toBuffer();
    const copyLength = Math.min(length, source.length - offset);
    target.set(source.subarray(offset, offset + copyLength), targetOffset);
    return copyLength;
  }

  toUint8Array(): Uint8Array {
    return new Uint8Array(this._toBuffer());
  }

  private _toBuffer(): Buffer {
    if (!this._buffer) {
      this._buffer = Buffer.from(this._data, "utf8");
    }
    return this._buffer;
  }
}

/**
 * Buffer chunk implementation
 */
export class BufferChunk implements DataChunk {
  private _data: Buffer;

  constructor(data: Buffer | Uint8Array) {
    this._data = Buffer.isBuffer(data) ? data : Buffer.from(data);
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
    return new Uint8Array(this._data);
  }
}

/**
 * Buffered stream with efficient chunk management
 */
export class BufferedStream extends Duplex {
  private _chunks: DataChunk[] = [];
  private _batchSize: number;
  private _reading: boolean = false;

  constructor(options?: BufferedStreamOptions) {
    super({
      readableHighWaterMark: options?.batchSize ?? 16384,
      writableHighWaterMark: options?.batchSize ?? 16384
    });
    this._batchSize = options?.batchSize ?? 16384;
  }

  override _write(
    chunk: Buffer | string,
    encoding: BufferEncoding,
    callback: (error?: Error | null) => void
  ): void {
    const dataChunk =
      typeof chunk === "string"
        ? new StringChunk(chunk)
        : new BufferChunk(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));

    this._chunks.push(dataChunk);

    if (this._reading) {
      this._pushChunks();
    }

    callback();
  }

  override _read(_size: number): void {
    this._reading = true;
    this._pushChunks();
  }

  private _pushChunks(): void {
    while (this._chunks.length > 0 && this._reading) {
      const chunk = this._chunks.shift()!;
      if (!this.push(chunk.toUint8Array())) {
        this._reading = false;
        break;
      }
    }
  }

  override _final(callback: (error?: Error | null) => void): void {
    this._pushChunks();
    this.push(null);
    callback();
  }

  /**
   * Get all buffered data as a single Uint8Array
   */
  toUint8Array(): Uint8Array {
    const arrays = this._chunks.map(c => c.toUint8Array());
    const totalLength = arrays.reduce((sum, arr) => sum + arr.length, 0);
    const result = new Uint8Array(totalLength);
    let offset = 0;
    for (const arr of arrays) {
      result.set(arr, offset);
      offset += arr.length;
    }
    return result;
  }

  /**
   * Get total buffered length
   */
  get bufferedLength(): number {
    return this._chunks.reduce((sum, c) => sum + c.length, 0);
  }
}

/**
 * Create a buffered stream
 */
export function createBufferedStream(options?: BufferedStreamOptions): BufferedStream {
  return new BufferedStream(options);
}

// =============================================================================
// Pipeline & Finished Options (for type exports)
// =============================================================================

export interface PipelineOptions {
  signal?: AbortSignal;
  end?: boolean;
}

export interface FinishedOptions {
  readable?: boolean;
  writable?: boolean;
  error?: boolean;
  signal?: AbortSignal;
}

// =============================================================================
// Utility Functions
// =============================================================================

/**
 * Convert a stream to a promise that resolves when finished
 */
export async function streamToPromise(
  stream: NodeJS.ReadableStream | NodeJS.WritableStream
): Promise<void> {
  return finished(stream);
}

/**
 * Collect all data from a readable stream into a Buffer
 */
export async function streamToBuffer(stream: NodeJS.ReadableStream): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

/**
 * Collect all data from a readable stream into a Uint8Array
 */
export async function streamToUint8Array(stream: NodeJS.ReadableStream): Promise<Uint8Array> {
  const buffer = await streamToBuffer(stream);
  return new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength);
}

/**
 * Collect all data from a readable stream into a string
 */
export async function streamToString(
  stream: NodeJS.ReadableStream,
  encoding: BufferEncoding = "utf8"
): Promise<string> {
  const buffer = await streamToBuffer(stream);
  return buffer.toString(encoding);
}

/**
 * Drain a stream (consume all data without processing)
 */
export async function drainStream(stream: NodeJS.ReadableStream): Promise<void> {
  for await (const _chunk of stream) {
    // Consume data
  }
}

/**
 * Copy from a readable stream to a writable stream
 */
export async function copyStream(
  source: NodeJS.ReadableStream,
  destination: NodeJS.WritableStream
): Promise<void> {
  return pipeline(source, destination);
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
// Additional Utility Functions
// =============================================================================

/**
 * Add abort signal handling to any stream
 */
export function addAbortSignal<T extends Readable | Writable | Transform | Duplex>(
  signal: AbortSignal,
  stream: T
): T {
  if (signal.aborted) {
    stream.destroy(new Error("Aborted"));
    return stream;
  }

  const onAbort = (): void => {
    stream.destroy(new Error("Aborted"));
  };

  signal.addEventListener("abort", onAbort, { once: true });

  stream.on("close", () => {
    signal.removeEventListener("abort", onAbort);
  });

  return stream;
}

/**
 * Create a readable stream from a generator function
 */
export function createReadableFromGenerator<T>(
  generator: () => AsyncGenerator<T, void, unknown>,
  options?: ReadableStreamOptions
): Readable {
  return Readable.from(generator(), {
    highWaterMark: options?.highWaterMark,
    objectMode: options?.objectMode ?? true
  });
}

/**
 * Create a readable stream from a Promise
 */
export function createReadableFromPromise<T>(
  promise: Promise<T>,
  options?: ReadableStreamOptions
): Readable {
  const readable = new Readable({
    highWaterMark: options?.highWaterMark,
    objectMode: options?.objectMode ?? true,
    read() {}
  });

  promise
    .then(value => {
      readable.push(value);
      readable.push(null);
    })
    .catch(err => {
      readable.destroy(err);
    });

  return readable;
}

/**
 * Compose multiple transform streams into one
 */
export function compose(...transforms: Transform[]): Transform {
  if (transforms.length === 0) {
    return new PassThrough();
  }

  if (transforms.length === 1) {
    return transforms[0];
  }

  const composed = new PassThrough();
  let current: Transform | NodeJS.WritableStream = transforms[0];

  for (let i = 1; i < transforms.length; i++) {
    current = (current as Transform).pipe(transforms[i]);
  }

  composed.pipe(transforms[0]);
  // Return composed as the entry point
  return Object.assign(composed, { _final: current }) as Transform;

  return composed;
}

/**
 * Wait for multiple streams to finish
 */
export async function finishedAll(
  streams: Array<NodeJS.ReadableStream | NodeJS.WritableStream>
): Promise<void> {
  await Promise.all(streams.map(stream => finished(stream)));
}

/**
 * Create a readable stream that emits nothing and immediately ends
 */
export function createEmptyReadable<_T = Uint8Array>(options?: ReadableStreamOptions): Readable {
  const readable = new Readable({
    highWaterMark: options?.highWaterMark,
    objectMode: options?.objectMode,
    read() {
      this.push(null);
    }
  });
  return readable;
}

/**
 * Create a writable stream that discards all data (like /dev/null)
 */
export function createNullWritable<_T = Uint8Array>(options?: WritableStreamOptions): Writable {
  return new Writable({
    highWaterMark: options?.highWaterMark,
    objectMode: options?.objectMode,
    write(_chunk, _encoding, callback) {
      callback();
    }
  });
}

/**
 * Promisified version of once for events
 */
export function once(
  emitter: EventEmitter,
  event: string,
  options?: { signal?: AbortSignal }
): Promise<any[]> {
  return new Promise((resolve, reject) => {
    const cleanup = (): void => {
      emitter.off(event, onEvent);
      emitter.off("error", onError);
      if (options?.signal) {
        options.signal.removeEventListener("abort", onAbort);
      }
    };

    const onEvent = (...args: any[]): void => {
      cleanup();
      resolve(args);
    };

    const onError = (err: Error): void => {
      cleanup();
      reject(err);
    };

    const onAbort = (): void => {
      cleanup();
      reject(new Error("Aborted"));
    };

    emitter.once(event, onEvent);
    emitter.once("error", onError);

    if (options?.signal) {
      if (options.signal.aborted) {
        onAbort();
        return;
      }
      options.signal.addEventListener("abort", onAbort);
    }
  });
}

/**
 * Convert a callback-based operation to a promise
 */
export function promisifyFn<T>(
  fn: (callback: (error?: Error | null, result?: T) => void) => void
): Promise<T> {
  return new Promise((resolve, reject) => {
    fn((error, result) => {
      if (error) {
        reject(error);
      } else {
        resolve(result as T);
      }
    });
  });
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
  return (
    obj instanceof Transform ||
    (isReadable(obj) && isWritable(obj) && typeof (obj as any)._transform === "function")
  );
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

// =============================================================================
// Stream State Inspection Functions
// =============================================================================

/**
 * Check if a stream has been destroyed
 */
export function isDestroyed(stream: Readable | Writable | Duplex): boolean {
  return stream.destroyed;
}

/**
 * Check if a readable stream has been disturbed (read from)
 */
export function isDisturbed(stream: Readable | Duplex): boolean {
  return stream.readableDidRead === true;
}

/**
 * Check if a stream has an error
 */
export function isErrored(stream: Readable | Writable | Duplex): boolean {
  return stream.errored !== null && stream.errored !== undefined;
}

// =============================================================================
// Default High Water Mark Management
// =============================================================================

/**
 * Get the default high water mark for streams
 */
export function getDefaultHighWaterMark(objectMode: boolean): number {
  // Default values from Node.js stream module
  return objectMode ? 16 : 16 * 1024;
}

/**
 * Set the default high water mark for streams
 * Note: This is a no-op in this implementation as we use fixed defaults
 */
export function setDefaultHighWaterMark(_objectMode: boolean, _value: number): void {
  // No-op - Node.js internal state cannot be modified safely
}

// =============================================================================
// Duplex Pair
// =============================================================================

/**
 * Create a pair of connected Duplex streams
 */
export function duplexPair<T = Buffer>(options?: DuplexOptions): [Duplex, Duplex] {
  // Use PassThrough as the simplest implementation
  const passthrough1 = new PassThrough(options);
  const passthrough2 = new PassThrough(options);

  const duplex1 = new Duplex({
    ...options,
    read(): void {
      // Will be pushed from duplex2
    },
    write(chunk: T, encoding: BufferEncoding, callback: (error?: Error | null) => void): void {
      passthrough1.write(chunk, encoding, callback);
    },
    final(callback: (error?: Error | null) => void): void {
      passthrough1.end(callback);
    }
  });

  const duplex2 = new Duplex({
    ...options,
    read(): void {
      // Will be pushed from duplex1
    },
    write(chunk: T, encoding: BufferEncoding, callback: (error?: Error | null) => void): void {
      passthrough2.write(chunk, encoding, callback);
    },
    final(callback: (error?: Error | null) => void): void {
      passthrough2.end(callback);
    }
  });

  // Connect them
  passthrough1.on("data", chunk => duplex2.push(chunk));
  passthrough1.on("end", () => duplex2.push(null));
  passthrough2.on("data", chunk => duplex1.push(chunk));
  passthrough2.on("end", () => duplex1.push(null));

  return [duplex1, duplex2];
}

// =============================================================================
// Stream Consumers
// =============================================================================

import * as nodeConsumers from "node:stream/consumers";

export const consumers = nodeConsumers;

// =============================================================================
// Promises API
// =============================================================================

import { pipeline as promisePipeline, finished as promiseFinished } from "node:stream/promises";

export const promises = {
  pipeline: promisePipeline,
  finished: promiseFinished
};
