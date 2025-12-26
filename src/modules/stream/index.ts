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
// Legacy exports for backward compatibility
// =============================================================================

// Re-export BaseTransform as alias for Transform (deprecated)
export { Transform as BaseTransform } from "./streams.js";
export type { TransformStreamOptions as BaseTransformOptions } from "./types.js";

// Re-export ReadableFromArray (deprecated, use createReadableFromArray)
export { Readable as ReadableFromArray } from "./streams.js";

// Re-export pipeStreams (deprecated, use pipeline)
export { pipeline as pipeStreams } from "./streams.js";
