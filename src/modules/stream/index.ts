/**
 * Stream Module
 *
 * Native stream implementations for Node.js and Browser.
 *
 * - Node.js: Uses native `stream` module (Readable, Writable, Transform, Duplex, PassThrough)
 * - Browser: Uses Web Streams API (ReadableStream, WritableStream, TransformStream)
 *
 * Both implementations provide the same API for cross-platform compatibility.
 *
 * @example
 * ```typescript
 * import {
 *   Readable,
 *   Writable,
 *   Transform,
 *   Duplex,
 *   PassThrough,
 *   pipeline,
 *   createTransform,
 *   streamToUint8Array
 * } from './modules/stream';
 *
 * // Create a transform stream
 * const uppercase = createTransform<Uint8Array, Uint8Array>(chunk => {
 *   const text = new TextDecoder().decode(chunk);
 *   return new TextEncoder().encode(text.toUpperCase());
 * });
 *
 * // Use pipeline for clean stream composition
 * await pipeline(readable, uppercase, writable);
 * ```
 */

// =============================================================================
// Types (shared between Node.js and Browser)
// =============================================================================

export type {
  // Options
  ReadableStreamOptions,
  WritableStreamOptions,
  TransformStreamOptions,
  DuplexStreamOptions,
  PullStreamOptions,
  BufferedStreamOptions,
  // Callbacks
  TransformCallback,
  FlushCallback,
  WriteCallback,
  DestroyCallback,
  // Interfaces
  IEventEmitter,
  IReadable,
  IWritable,
  ITransform,
  IDuplex,
  IPullStream,
  IBufferedStream,
  IPassThrough,
  ICollector,
  // Utility types
  DataChunk,
  EventListener,
  PipelineSource,
  PipelineTransform,
  PipelineDestination,
  ReadWriteBufferOptions
} from "./types.js";

// =============================================================================
// Native Stream Classes and Functions (platform-specific)
// =============================================================================

// Import for internal use
import {
  createReadableFromArray as _createReadableFromArray,
  createTransform as _createTransform,
  concatUint8Arrays as _concatUint8Arrays
} from "./streams.js";

export {
  // Core Classes
  Readable,
  Writable,
  Transform,
  Duplex,
  PassThrough,
  EventEmitter,
  // Specialized Streams
  Collector,
  PullStream,
  BufferedStream,
  StringChunk,
  BufferChunk,
  // Factory Functions
  createReadable,
  createWritable,
  createTransform,
  createCollector,
  createPassThrough,
  createPullStream,
  createBufferedStream,
  createReadableFromArray,
  createReadableFromAsyncIterable,
  createReadableFromGenerator,
  createReadableFromPromise,
  createDuplex,
  createEmptyReadable,
  createNullWritable,
  // Pipeline & Utilities
  pipeline,
  finished,
  streamToPromise,
  streamToUint8Array,
  streamToBuffer,
  streamToString,
  drainStream,
  copyStream,
  concatUint8Arrays,
  // Utility Functions
  addAbortSignal,
  compose,
  finishedAll,
  once,
  // Type Guards
  isReadable,
  isWritable,
  isTransform,
  isDuplex,
  isStream,
  // Stream state inspection
  isDestroyed,
  isDisturbed,
  isErrored,
  // High water mark management
  getDefaultHighWaterMark,
  setDefaultHighWaterMark,
  // Duplex pair
  duplexPair,
  // Consumers & Promises
  consumers,
  promises,
  // Types
  type PipelineOptions,
  type FinishedOptions
} from "./streams.js";

// =============================================================================
// ChunkedBuilder (platform-independent)
// =============================================================================

export {
  ChunkedBuilder,
  TransactionalChunkedBuilder,
  type ChunkedBuilderOptions,
  type BuilderSnapshot
} from "./chunked-builder.js";

// =============================================================================
// Binary Utilities (platform-independent)
// =============================================================================

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/**
 * Convert string to Uint8Array
 */
export function stringToUint8Array(str: string): Uint8Array {
  return encoder.encode(str);
}

/**
 * Convert Uint8Array to string
 */
export function uint8ArrayToString(arr: Uint8Array, encoding?: string): string {
  const dec = encoding ? new TextDecoder(encoding) : decoder;
  return dec.decode(arr);
}

/**
 * Compare two Uint8Arrays for equality
 */
export function uint8ArrayEquals(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) {
    return false;
  }
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) {
      return false;
    }
  }
  return true;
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
 * Slice Uint8Array (returns a copy)
 */
export function uint8ArraySlice(arr: Uint8Array, start?: number, end?: number): Uint8Array {
  return arr.slice(start, end);
}

// =============================================================================
// Buffer Compatibility Layer
// =============================================================================

/**
 * Convert any buffer-like input to Uint8Array
 * Accepts: string, Uint8Array, ArrayBuffer, number[]
 *
 * @example
 * ```typescript
 * const data = toUint8Array("hello");           // from string
 * const data = toUint8Array([1, 2, 3]);         // from array
 * const data = toUint8Array(arrayBuffer);       // from ArrayBuffer
 * const data = toUint8Array(existingUint8);     // passthrough
 * ```
 */
export function toUint8Array(input: string | Uint8Array | ArrayBuffer | number[]): Uint8Array {
  if (input instanceof Uint8Array) {
    return input;
  }
  if (typeof input === "string") {
    return encoder.encode(input);
  }
  if (input instanceof ArrayBuffer) {
    return new Uint8Array(input);
  }
  if (Array.isArray(input)) {
    return new Uint8Array(input);
  }
  throw new Error("Cannot convert to Uint8Array: unsupported input type");
}

/**
 * Convert any input to string
 * Accepts: string, Uint8Array, ArrayBuffer, number[]
 *
 * @example
 * ```typescript
 * const str = toString(uint8Array);
 * const str = toString(arrayBuffer);
 * const str = toString("already a string");
 * ```
 */
export function toString(
  input: string | Uint8Array | ArrayBuffer | number[],
  encoding?: string
): string {
  if (typeof input === "string") {
    return input;
  }
  const arr = toUint8Array(input);
  const dec = encoding ? new TextDecoder(encoding) : decoder;
  return dec.decode(arr);
}

// =============================================================================
// High-Level Convenience Functions
// =============================================================================

/**
 * Collect all data from a readable stream into an array
 * Works with both object mode and binary streams
 *
 * @example
 * ```typescript
 * const data = await collect(readable);
 * ```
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
 *
 * @example
 * ```typescript
 * const str = await text(readable);
 * ```
 */
export async function text(stream: {
  [Symbol.asyncIterator](): AsyncIterator<Uint8Array>;
}): Promise<string> {
  const chunks: Uint8Array[] = [];
  for await (const chunk of stream) {
    chunks.push(chunk);
  }
  return uint8ArrayToString(_concatUint8Arrays(chunks));
}

/**
 * Read entire stream and parse as JSON
 *
 * @example
 * ```typescript
 * const data = await json<MyType>(readable);
 * ```
 */
export async function json<T = any>(stream: {
  [Symbol.asyncIterator](): AsyncIterator<Uint8Array>;
}): Promise<T> {
  const str = await text(stream);
  return JSON.parse(str) as T;
}

/**
 * Read entire stream as Uint8Array
 *
 * @example
 * ```typescript
 * const data = await bytes(readable);
 * ```
 */
export async function bytes(stream: {
  [Symbol.asyncIterator](): AsyncIterator<Uint8Array>;
}): Promise<Uint8Array> {
  const chunks: Uint8Array[] = [];
  for await (const chunk of stream) {
    chunks.push(chunk);
  }
  return _concatUint8Arrays(chunks);
}

/**
 * Create a readable stream from a string
 *
 * @example
 * ```typescript
 * const stream = fromString("Hello World");
 * ```
 */
export function fromString(str: string): ReturnType<typeof _createReadableFromArray> {
  return _createReadableFromArray([stringToUint8Array(str)]);
}

/**
 * Create a readable stream from JSON data
 *
 * @example
 * ```typescript
 * const stream = fromJSON({ hello: "world" });
 * ```
 */
export function fromJSON(data: any): ReturnType<typeof _createReadableFromArray> {
  return fromString(JSON.stringify(data));
}

/**
 * Create a readable stream from a Uint8Array
 *
 * @example
 * ```typescript
 * const stream = fromBytes(new Uint8Array([1, 2, 3]));
 * ```
 */
export function fromBytes(data: Uint8Array): ReturnType<typeof _createReadableFromArray> {
  return _createReadableFromArray([data]);
}

/**
 * Transform stream with a simple mapping function
 *
 * @example
 * ```typescript
 * const upper = transform(chunk => chunk.toUpperCase());
 * await pipeline(source, upper, destination);
 * ```
 */
export function transform<TIn = Uint8Array, TOut = TIn>(
  fn: (chunk: TIn) => TOut | Promise<TOut>
): ReturnType<typeof _createTransform<TIn, TOut>> {
  return _createTransform<TIn, TOut>(fn);
}

/**
 * Filter stream chunks based on a predicate
 *
 * @example
 * ```typescript
 * const evenOnly = filter<number>(n => n % 2 === 0);
 * ```
 */
export function filter<T>(
  predicate: (chunk: T) => boolean | Promise<boolean>
): ReturnType<typeof _createTransform<T, T>> {
  return _createTransform<T, T>(
    async chunk => {
      if (await predicate(chunk)) {
        return chunk;
      }
      // Return undefined to skip this chunk (transform will not emit it)
      return undefined as any;
    },
    { objectMode: true }
  );
}

// =============================================================================
// Legacy exports for backward compatibility
// =============================================================================

// Re-export BaseTransform as alias for Transform (deprecated)
export { Transform as BaseTransform } from "./streams.js";
export type { TransformStreamOptions as BaseTransformOptions } from "./types.js";

// Re-export ReadableFromArray (deprecated, use createReadableFromArray)
export { Readable as ReadableFromArray } from "./streams.js";

// Re-export pipeStreams (deprecated, use pipeline)
export { pipeline as pipeStreams } from "./streams.js";
