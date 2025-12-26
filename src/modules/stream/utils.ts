/**
 * Stream Utilities
 *
 * Common utilities for working with streams.
 * Works identically in both browser and Node.js environments.
 */

import { EventEmitter } from "./event-emitter.js";
import { BaseTransform, type TransformCallback } from "./base-transform.js";

// Re-export shared utilities
export {
  textEncoder,
  textDecoder,
  stringToUint8Array,
  uint8ArrayToString,
  uint8ArrayEquals,
  uint8ArrayIndexOf,
  uint8ArraySlice,
  toUint8Array,
  bufferToString,
  concatUint8Arrays
} from "./shared.js";

// Import for internal use
import { stringToUint8Array, uint8ArrayToString, concatUint8Arrays } from "./shared.js";

// =============================================================================
// Stream Promise Utilities
// =============================================================================

/**
 * Convert a transform stream to a Promise that resolves when finished
 */
export function streamToPromise(stream: EventEmitter): Promise<void> {
  return new Promise((resolve, reject) => {
    stream.once("finish", resolve);
    stream.once("end", resolve);
    stream.once("error", reject);
  });
}

/**
 * Collect all data from a stream into a Uint8Array
 */
export async function streamToUint8Array(stream: EventEmitter): Promise<Uint8Array> {
  const chunks: Uint8Array[] = [];
  let totalLength = 0;

  return new Promise((resolve, reject) => {
    stream.on("data", (chunk: Uint8Array) => {
      chunks.push(chunk);
      totalLength += chunk.length;
    });

    stream.once("end", () => {
      // Fast path for single chunk
      if (chunks.length === 1) {
        resolve(chunks[0]);
        return;
      }
      // Allocate exact size
      const result = new Uint8Array(totalLength);
      let offset = 0;
      for (let i = 0, len = chunks.length; i < len; i++) {
        const chunk = chunks[i];
        result.set(chunk, offset);
        offset += chunk.length;
      }
      resolve(result);
    });

    stream.once("error", reject);
  });
}

/**
 * Collect all data from a stream into a string
 */
export async function streamToString(stream: EventEmitter, encoding?: string): Promise<string> {
  const buffer = await streamToUint8Array(stream);
  return uint8ArrayToString(buffer, encoding);
}

// =============================================================================
// Transform Factory
// =============================================================================

/**
 * Create a transform stream from a simple transform function
 */
export function createTransform<TInput = Uint8Array, TOutput = Uint8Array>(
  transformFn: (chunk: TInput) => TOutput | Promise<TOutput>,
  options?: { objectMode?: boolean }
): BaseTransform<TInput, TOutput> {
  return new (class extends BaseTransform<TInput, TOutput> {
    constructor() {
      super({ objectMode: options?.objectMode ?? false });
    }

    processChunk(chunk: TInput, callback: TransformCallback<TOutput>): void {
      try {
        const result = transformFn(chunk);
        if (result instanceof Promise) {
          result.then(data => callback(null, data)).catch(err => callback(err as Error));
        } else {
          callback(null, result);
        }
      } catch (err) {
        callback(err as Error);
      }
    }
  })();
}

// =============================================================================
// Stream Classes
// =============================================================================

/**
 * Writable stream that collects all chunks
 */
export class Collector<T = Uint8Array> extends EventEmitter {
  chunks: T[] = [];
  private _finished: boolean = false;

  write(chunk: T): boolean {
    this.chunks.push(chunk);
    return true;
  }

  end(chunk?: T): void {
    if (chunk !== undefined) {
      this.chunks.push(chunk);
    }
    this._finished = true;
    this.emit("finish");
    this.emit("end");
  }

  destroy(): void {
    this.chunks.length = 0;
    this.emit("close");
  }

  get isFinished(): boolean {
    return this._finished;
  }
}

/**
 * Create a collector that collects all stream chunks
 */
export function createCollector<T = Uint8Array>(_options?: { objectMode?: boolean }): Collector<T> {
  return new Collector<T>();
}

/**
 * Readable stream from array
 */
export class ReadableFromArray<T = Uint8Array> extends EventEmitter {
  private _data: T[];
  private _index: number = 0;
  private _started: boolean = false;
  private _finished: boolean = false;

  constructor(data: T[], _options?: { objectMode?: boolean }) {
    super();
    this._data = data;
  }

  /**
   * Start reading (emitting data events)
   */
  start(): void {
    if (this._started) {
      return;
    }
    this._started = true;

    const emitNext = (): void => {
      if (this._index < this._data.length) {
        this.emit("data", this._data[this._index++]);
        // Use setTimeout to allow async processing
        setTimeout(emitNext, 0);
      } else {
        this._finished = true;
        this.emit("end");
      }
    };

    emitNext();
  }

  /**
   * Pipe to another stream
   */
  pipe<T2 extends EventEmitter & { write: (chunk: T) => boolean; end: () => void }>(
    destination: T2
  ): T2 {
    this.on("data", chunk => {
      destination.write(chunk);
    });

    this.on("end", () => {
      destination.end();
    });

    this.start();
    return destination;
  }

  get isFinished(): boolean {
    return this._finished;
  }
}

/**
 * Create a readable stream from an array
 */
export function createReadableFromArray<T = Uint8Array>(
  data: T[],
  options?: { objectMode?: boolean }
): ReadableFromArray<T> {
  return new ReadableFromArray<T>(data, options);
}

// =============================================================================
// Pipeline Utilities
// =============================================================================

/**
 * Pipe multiple streams together
 */
export async function pipeStreams(
  source: ReadableFromArray<any> | BaseTransform<any, any>,
  ...destinations: Array<BaseTransform<any, any> | Collector<any>>
): Promise<void> {
  if (destinations.length === 0) {
    throw new Error("At least one destination is required");
  }

  // Chain the streams
  let current: any = source;
  for (const dest of destinations) {
    current.pipe(dest);
    current = dest;
  }

  // Start the source if it's a ReadableFromArray
  if (source instanceof ReadableFromArray) {
    source.start();
  }

  // Wait for the last stream to finish
  const last = destinations[destinations.length - 1];
  return streamToPromise(last);
}

/**
 * Drain a stream (consume all data without processing)
 */
export async function drainStream(stream: EventEmitter): Promise<void> {
  return new Promise((resolve, reject) => {
    stream.on("data", () => {
      // Consume data
    });
    stream.once("end", resolve);
    stream.once("error", reject);
  });
}

// =============================================================================
// Type Guards
// =============================================================================

/**
 * Check if an object is a stream-like object
 */
export function isStream(obj: any): boolean {
  if (!obj || typeof obj !== "object") {
    return false;
  }
  return (
    typeof obj.pipe === "function" ||
    typeof obj.write === "function" ||
    typeof obj.on === "function"
  );
}

/**
 * Check if a stream is readable
 */
export function isReadable(stream: any): boolean {
  if (!stream || typeof stream !== "object") {
    return false;
  }
  return typeof stream.pipe === "function" || typeof stream.read === "function";
}

/**
 * Check if a stream is writable
 */
export function isWritable(stream: any): boolean {
  if (!stream || typeof stream !== "object") {
    return false;
  }
  return typeof stream.write === "function";
}

/**
 * Check if a stream is a transform stream
 */
export function isTransform(stream: any): boolean {
  if (!stream || typeof stream !== "object") {
    return false;
  }
  return (
    typeof stream.processChunk === "function" &&
    typeof stream.write === "function" &&
    typeof stream.pipe === "function"
  );
}

// =============================================================================
// High-Level Stream Consumers
// =============================================================================

/**
 * Collect all data from a readable stream into an array
 */
export async function collect<T>(stream: {
  [Symbol.asyncIterator](): AsyncIterator<T>;
}): Promise<T[]> {
  const result: T[] = [];
  for await (const chunk of stream) {
    result.push(chunk);
  }
  return result;
}

/**
 * Read entire stream as text (UTF-8)
 */
export async function text(stream: {
  [Symbol.asyncIterator](): AsyncIterator<Uint8Array>;
}): Promise<string> {
  const chunks: Uint8Array[] = [];
  let totalLength = 0;
  for await (const chunk of stream) {
    chunks.push(chunk);
    totalLength += chunk.length;
  }
  // Fast path: single chunk
  if (chunks.length === 1) {
    return uint8ArrayToString(chunks[0]);
  }
  // Allocate exact size
  const result = new Uint8Array(totalLength);
  let offset = 0;
  for (let i = 0, len = chunks.length; i < len; i++) {
    const c = chunks[i];
    result.set(c, offset);
    offset += c.length;
  }
  return uint8ArrayToString(result);
}

/**
 * Read entire stream and parse as JSON
 */
export async function json<T = unknown>(stream: {
  [Symbol.asyncIterator](): AsyncIterator<Uint8Array>;
}): Promise<T> {
  const str = await text(stream);
  return JSON.parse(str) as T;
}

/**
 * Read entire stream as Uint8Array
 */
export async function bytes(stream: {
  [Symbol.asyncIterator](): AsyncIterator<Uint8Array>;
}): Promise<Uint8Array> {
  const chunks: Uint8Array[] = [];
  let totalLength = 0;
  for await (const chunk of stream) {
    chunks.push(chunk);
    totalLength += chunk.length;
  }
  // Fast path: single chunk
  if (chunks.length === 1) {
    return chunks[0];
  }
  // Allocate exact size
  const result = new Uint8Array(totalLength);
  let offset = 0;
  for (let i = 0, len = chunks.length; i < len; i++) {
    const c = chunks[i];
    result.set(c, offset);
    offset += c.length;
  }
  return result;
}

// =============================================================================
// Stream Factory Helpers
// =============================================================================

/**
 * Create a readable stream from a string
 */
export function fromString(str: string): ReadableFromArray<Uint8Array> {
  return createReadableFromArray([stringToUint8Array(str)]);
}

/**
 * Create a readable stream from JSON data
 */
export function fromJSON(data: unknown): ReadableFromArray<Uint8Array> {
  return fromString(JSON.stringify(data));
}

/**
 * Create a readable stream from a Uint8Array
 */
export function fromBytes(data: Uint8Array): ReadableFromArray<Uint8Array> {
  return createReadableFromArray([data]);
}

/**
 * Transform stream with a simple mapping function
 */
export function transform<TIn = Uint8Array, TOut = TIn>(
  fn: (chunk: TIn) => TOut | Promise<TOut>
): BaseTransform<TIn, TOut> {
  return createTransform<TIn, TOut>(fn);
}

/**
 * Filter stream chunks based on a predicate
 */
export function filter<T>(
  predicate: (chunk: T) => boolean | Promise<boolean>
): BaseTransform<T, T> {
  return createTransform<T, T>(
    async chunk => {
      if (await predicate(chunk)) {
        return chunk;
      }
      return undefined as T;
    },
    { objectMode: true }
  );
}
