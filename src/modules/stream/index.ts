/**
 * Stream Module
 *
 * Universal stream utilities that work identically in both Browser and Node.js.
 * All APIs use Uint8Array for binary data, ensuring 100% compatibility across environments.
 *
 * @example
 * import {
 *   BaseTransform,
 *   BufferedStream,
 *   PullStream,
 *   ChunkedBuilder,
 *   stringToUint8Array,
 *   uint8ArrayToString,
 *   createTransform
 * } from './modules/stream';
 */

// =============================================================================
// Core Classes
// =============================================================================

export {
  BaseTransform,
  EventEmitter,
  type BaseTransformOptions,
  type TransformCallback
} from "./base-transform.js";

export {
  BufferedStream,
  StringChunk,
  BufferChunk,
  concatUint8Arrays,
  type BufferedStreamOptions,
  type DataChunk
} from "./buffered-stream.js";

export {
  ChunkedBuilder,
  TransactionalChunkedBuilder,
  type ChunkedBuilderOptions,
  type BuilderSnapshot
} from "./chunked-builder.js";

export { PullStream, type PullStreamOptions } from "./pull-stream.js";

// =============================================================================
// Utilities
// =============================================================================

export {
  // String/Binary conversion
  stringToUint8Array,
  uint8ArrayToString,
  uint8ArrayEquals,
  uint8ArrayIndexOf,
  uint8ArraySlice,
  // Stream utilities
  streamToPromise,
  streamToUint8Array,
  streamToString,
  createTransform,
  createCollector,
  createReadableFromArray,
  pipeStreams,
  drainStream,
  // Type guards
  isStream,
  isReadable,
  isWritable,
  isTransform,
  // Classes
  Collector,
  ReadableFromArray
} from "./utils.js";
