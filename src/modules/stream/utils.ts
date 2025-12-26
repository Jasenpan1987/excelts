/**
 * Stream Utilities
 *
 * Common utilities for working with streams.
 * Works identically in both browser and Node.js environments.
 */

import { BaseTransform, EventEmitter, type TransformCallback } from "./base-transform.js";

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
  const len = a.length;
  if (len !== b.length) {
    return false;
  }
  for (let i = 0; i < len; i++) {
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
  const needleLen = needle.length;
  if (needleLen === 0) {
    return start;
  }

  const haystackLen = haystack.length;
  if (needleLen > haystackLen) {
    return -1;
  }

  const firstByte = needle[0];
  const end = haystackLen - needleLen;

  outer: for (let i = start; i <= end; i++) {
    // Quick check first byte
    if (haystack[i] !== firstByte) {
      continue;
    }
    // Check rest of pattern
    for (let j = 1; j < needleLen; j++) {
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
export function createCollector<T = Uint8Array>(options?: { objectMode?: boolean }): Collector<T> {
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
 * const str = bufferToString(uint8Array);
 * const str = bufferToString(arrayBuffer);
 * const str = bufferToString("already a string");
 * ```
 */
export function bufferToString(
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
// Concatenation Utilities
// =============================================================================

/**
 * Concatenate multiple Uint8Arrays
 */
export function concatUint8Arrays(arrays: Uint8Array[]): Uint8Array {
  const len = arrays.length;
  if (len === 0) {
    return new Uint8Array(0);
  }
  if (len === 1) {
    return arrays[0];
  }

  // Use for loop instead of reduce for better performance
  let totalLength = 0;
  for (let i = 0; i < len; i++) {
    totalLength += arrays[i].length;
  }

  const result = new Uint8Array(totalLength);
  let offset = 0;
  for (let i = 0; i < len; i++) {
    const arr = arrays[i];
    result.set(arr, offset);
    offset += arr.length;
  }

  return result;
}

// =============================================================================
// High-Level Stream Consumers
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
  return uint8ArrayToString(concatUint8Arrays(chunks));
}

/**
 * Read entire stream and parse as JSON
 *
 * @example
 * ```typescript
 * const data = await json<MyType>(readable);
 * ```
 */
export async function json<T = unknown>(stream: {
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
  return concatUint8Arrays(chunks);
}

// =============================================================================
// Stream Factory Helpers
// =============================================================================

/**
 * Create a readable stream from a string
 *
 * @example
 * ```typescript
 * const stream = fromString("Hello World");
 * ```
 */
export function fromString(str: string): ReadableFromArray<Uint8Array> {
  return createReadableFromArray([stringToUint8Array(str)]);
}

/**
 * Create a readable stream from JSON data
 *
 * @example
 * ```typescript
 * const stream = fromJSON({ hello: "world" });
 * ```
 */
export function fromJSON(data: unknown): ReadableFromArray<Uint8Array> {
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
export function fromBytes(data: Uint8Array): ReadableFromArray<Uint8Array> {
  return createReadableFromArray([data]);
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
): BaseTransform<TIn, TOut> {
  return createTransform<TIn, TOut>(fn);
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
): BaseTransform<T, T> {
  return createTransform<T, T>(
    async chunk => {
      if (await predicate(chunk)) {
        return chunk;
      }
      // Return undefined to skip this chunk (transform will not emit it)
      return undefined as T;
    },
    { objectMode: true }
  );
}
