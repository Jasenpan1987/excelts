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
  promisify,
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
// Utility Functions (platform-independent)
// =============================================================================

export {
  // Cached encoder/decoder
  textEncoder,
  textDecoder,
  // Binary conversions
  stringToUint8Array,
  uint8ArrayToString,
  uint8ArrayEquals,
  uint8ArrayIndexOf,
  uint8ArraySlice,
  toUint8Array,
  bufferToString
} from "./shared.js";

export {
  // High-level stream consumers
  collect,
  text,
  json,
  bytes,
  // Stream factory helpers
  fromString,
  fromJSON,
  fromBytes,
  transform,
  filter
} from "./utils.js";

// Re-export concatArrays alias from shared
export { concatUint8Arrays as concatArrays } from "./shared.js";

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

// Re-export toString as alias (deprecated, use bufferToString)
export { bufferToString as toString } from "./utils.js";
