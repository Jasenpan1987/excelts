/**
 * Browser True Streaming Compression
 *
 * Uses native CompressionStream("deflate-raw") for real chunk-by-chunk streaming.
 * Falls back to buffered compression if not supported.
 *
 * API is 100% compatible with Node.js version - returns Transform stream.
 */

import { Transform } from "../stream/streams.browser";
import { deflateRawCompressed, inflateRaw } from "./deflate-fallback";

export interface StreamCompressOptions {
  level?: number;
}

/**
 * Check if browser supports deflate-raw CompressionStream
 * Does NOT cache - always checks current state (for testability)
 */
export function hasDeflateRaw(): boolean {
  try {
    if (typeof CompressionStream === "undefined") {
      return false;
    }
    new CompressionStream("deflate-raw");
    return true;
  } catch {
    return false;
  }
}

/**
 * Browser True Streaming Deflate using CompressionStream API
 * Returns a Transform stream - 100% API compatible with Node.js version
 */
class TrueStreamingDeflate extends Transform<Uint8Array, Uint8Array> {
  private compressionStream: CompressionStream;
  private writer: WritableStreamDefaultWriter<Uint8Array>;
  private reader: ReadableStreamDefaultReader<Uint8Array>;
  private readingStarted = false;
  private readPromise: Promise<void> | null = null;

  constructor(_level: number) {
    super();
    this.compressionStream = new CompressionStream("deflate-raw");
    this.writer = this.compressionStream.writable.getWriter();
    this.reader = this.compressionStream.readable.getReader();
  }

  private startReading(): void {
    if (this.readingStarted) {
      return;
    }
    this.readingStarted = true;

    this.readPromise = (async () => {
      try {
        while (true) {
          const { value, done } = await this.reader.read();
          if (done) {
            break;
          }
          if (value) {
            this.push(value);
          }
        }
      } catch (err) {
        this.destroy(err instanceof Error ? err : new Error(String(err)));
      }
    })();
  }

  override _transform(
    chunk: Uint8Array,
    _encoding: string,
    callback: (error?: Error | null, data?: Uint8Array) => void
  ): void {
    this.startReading();

    this.writer
      .write(chunk)
      .then(() => callback())
      .catch(err => callback(err instanceof Error ? err : new Error(String(err))));
  }

  override _flush(callback: (error?: Error | null, data?: Uint8Array) => void): void {
    this.startReading();

    this.writer
      .close()
      .then(() => this.readPromise)
      .then(() => callback())
      .catch(err => callback(err instanceof Error ? err : new Error(String(err))));
  }
}

/**
 * Fallback Deflate using pure JS compression (buffers all data)
 * Returns a Transform stream - same API as TrueStreamingDeflate
 */
class FallbackDeflate extends Transform<Uint8Array, Uint8Array> {
  private chunks: Uint8Array[] = [];

  constructor(_level: number) {
    super();
  }

  override _transform(
    chunk: Uint8Array,
    _encoding: string,
    callback: (error?: Error | null, data?: Uint8Array) => void
  ): void {
    // Buffer the chunk - will compress at end
    this.chunks.push(chunk);
    callback();
  }

  override _flush(callback: (error?: Error | null, data?: Uint8Array) => void): void {
    try {
      // Concatenate all chunks
      const totalLength = this.chunks.reduce((sum, c) => sum + c.length, 0);
      const data = new Uint8Array(totalLength);
      let offset = 0;
      for (const chunk of this.chunks) {
        data.set(chunk, offset);
        offset += chunk.length;
      }

      // Compress and emit
      const compressed = deflateRawCompressed(data);
      this.push(compressed);
      callback();
    } catch (err) {
      callback(err instanceof Error ? err : new Error(String(err)));
    }
  }
}

/**
 * Create a true streaming DEFLATE compressor
 * Returns a Transform stream that emits compressed data
 *
 * API is 100% compatible with Node.js version
 */
export function createDeflateStream(
  options: StreamCompressOptions = {}
): Transform<Uint8Array, Uint8Array> {
  const level = options.level ?? 6;

  if (hasDeflateRaw()) {
    // Use native CompressionStream - true streaming
    return new TrueStreamingDeflate(level);
  } else {
    // Fallback: buffer everything, compress at end
    return new FallbackDeflate(level);
  }
}

/**
 * Browser True Streaming Inflate using DecompressionStream API
 * Returns a Transform stream - 100% API compatible with Node.js version
 */
class TrueStreamingInflate extends Transform<Uint8Array, Uint8Array> {
  private decompressionStream: DecompressionStream;
  private writer: WritableStreamDefaultWriter<Uint8Array>;
  private reader: ReadableStreamDefaultReader<Uint8Array>;
  private readingStarted = false;
  private readPromise: Promise<void> | null = null;

  constructor() {
    super();
    this.decompressionStream = new DecompressionStream("deflate-raw");
    this.writer = this.decompressionStream.writable.getWriter();
    this.reader = this.decompressionStream.readable.getReader();
  }

  private startReading(): void {
    if (this.readingStarted) {
      return;
    }
    this.readingStarted = true;

    this.readPromise = (async () => {
      try {
        while (true) {
          const { value, done } = await this.reader.read();
          if (done) {
            break;
          }
          if (value) {
            this.push(value);
          }
        }
      } catch (err) {
        this.destroy(err instanceof Error ? err : new Error(String(err)));
      }
    })();
  }

  override _transform(
    chunk: Uint8Array,
    _encoding: string,
    callback: (error?: Error | null, data?: Uint8Array) => void
  ): void {
    this.startReading();

    this.writer
      .write(chunk)
      .then(() => callback())
      .catch(err => callback(err instanceof Error ? err : new Error(String(err))));
  }

  override _flush(callback: (error?: Error | null, data?: Uint8Array) => void): void {
    this.startReading();

    this.writer
      .close()
      .then(() => this.readPromise)
      .then(() => callback())
      .catch(err => callback(err instanceof Error ? err : new Error(String(err))));
  }
}

/**
 * Fallback Inflate using pure JS decompression
 * Returns a Transform stream - same API as TrueStreamingInflate
 */
class FallbackInflate extends Transform<Uint8Array, Uint8Array> {
  private chunks: Uint8Array[] = [];

  constructor() {
    super();
  }

  override _transform(
    chunk: Uint8Array,
    _encoding: string,
    callback: (error?: Error | null, data?: Uint8Array) => void
  ): void {
    // Buffer the chunk - will decompress at end
    this.chunks.push(chunk);
    callback();
  }

  override _flush(callback: (error?: Error | null, data?: Uint8Array) => void): void {
    try {
      // Concatenate all chunks
      const totalLength = this.chunks.reduce((sum, c) => sum + c.length, 0);
      const data = new Uint8Array(totalLength);
      let offset = 0;
      for (const chunk of this.chunks) {
        data.set(chunk, offset);
        offset += chunk.length;
      }

      // Decompress and emit
      const decompressed = inflateRaw(data);
      this.push(decompressed);
      callback();
    } catch (err) {
      callback(err instanceof Error ? err : new Error(String(err)));
    }
  }
}

/**
 * Create a true streaming INFLATE decompressor
 * Returns a Transform stream that emits decompressed data
 *
 * API is 100% compatible with Node.js version
 */
export function createInflateStream(): Transform<Uint8Array, Uint8Array> {
  if (hasDeflateRaw()) {
    // Use native DecompressionStream - true streaming
    return new TrueStreamingInflate();
  } else {
    // Fallback: buffer everything, decompress at end
    return new FallbackInflate();
  }
}
