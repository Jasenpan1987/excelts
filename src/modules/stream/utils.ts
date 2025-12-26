/**
 * Stream Utilities
 *
 * Common utilities for working with streams.
 * Works identically in both browser and Node.js environments.
 */

import { BaseTransform, EventEmitter, type TransformCallback } from "./base-transform.js";
import { concatUint8Arrays } from "./buffered-stream.js";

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

  return new Promise((resolve, reject) => {
    stream.on("data", (chunk: Uint8Array) => {
      chunks.push(chunk);
    });

    stream.once("end", () => {
      resolve(concatUint8Arrays(chunks));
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
    this.chunks = [];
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
  return (
    obj &&
    typeof obj === "object" &&
    (typeof obj.pipe === "function" ||
      typeof obj.write === "function" ||
      typeof obj.on === "function")
  );
}

/**
 * Check if a stream is readable
 */
export function isReadable(stream: any): boolean {
  return (
    isStream(stream) && (typeof stream.pipe === "function" || typeof stream.read === "function")
  );
}

/**
 * Check if a stream is writable
 */
export function isWritable(stream: any): boolean {
  return isStream(stream) && typeof stream.write === "function";
}

/**
 * Check if a stream is a transform stream
 */
export function isTransform(stream: any): boolean {
  return (
    isStream(stream) &&
    typeof stream.processChunk === "function" &&
    typeof stream.write === "function" &&
    typeof stream.pipe === "function"
  );
}
