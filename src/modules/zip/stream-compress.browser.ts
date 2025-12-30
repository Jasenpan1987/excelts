export * from "../archive/stream-compress.browser";
export * from "../archive/stream-compress.browser";
/**
 * Browser True Streaming Compression
 *
 * Uses native CompressionStream("deflate-raw") for real chunk-by-chunk streaming.
 * Falls back to buffered compression if not supported.
 *
 * API compatible with Node.js version - supports .on("data"), .on("end"), .write(callback), .end()
 */

import { EventEmitter } from "../stream";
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
 * Simple EventEmitter-based - emits "data" as compressed chunks arrive
 */
class TrueStreamingDeflate extends EventEmitter {
  private compressionStream: CompressionStream;
  private writer: WritableStreamDefaultWriter<Uint8Array>;
  private reader: ReadableStreamDefaultReader<Uint8Array>;
  private readPromise: Promise<void>;
  private ended = false;

  constructor(_level: number) {
    super();
    this.compressionStream = new CompressionStream("deflate-raw");
    this.writer =
      this.compressionStream.writable.getWriter() as WritableStreamDefaultWriter<Uint8Array>;
    this.reader = this.compressionStream.readable.getReader();

    // Start reading immediately - emit "data" events as compressed chunks arrive
    this.readPromise = this._startReading();
  }

  private async _startReading(): Promise<void> {
    try {
      while (true) {
        const { value, done } = await this.reader.read();
        if (done) {
          break;
        }
        if (value) {
          this.emit("data", value);
        }
      }
      this.emit("end");
    } catch (err) {
      this.emit("error", err instanceof Error ? err : new Error(String(err)));
    }
  }

  /**
   * Write data to compress - supports callback for async completion
   */
  write(chunk: Uint8Array, callback?: (err?: Error | null) => void): boolean {
    if (this.ended) {
      const err = new Error("write after end");
      if (callback) {
        callback(err);
      } else {
        this.emit("error", err);
      }
      return false;
    }

    this.writer
      .write(chunk)
      .then(() => {
        if (callback) {
          callback();
        }
      })
      .catch(err => {
        const error = err instanceof Error ? err : new Error(String(err));
        if (callback) {
          callback(error);
        } else {
          this.emit("error", error);
        }
      });

    return true;
  }

  /**
   * End the stream
   */
  end(callback?: (err?: Error | null) => void): void {
    if (this.ended) {
      if (callback) {
        callback();
      }
      return;
    }
    this.ended = true;

    this.writer
      .close()
      .then(() => this.readPromise)
      .then(() => {
        if (callback) {
          callback();
        }
      })
      .catch(err => {
        const error = err instanceof Error ? err : new Error(String(err));
        if (callback) {
          callback(error);
        } else {
          this.emit("error", error);
        }
      });
  }

  destroy(err?: Error): void {
    this.ended = true;
    if (err) {
      this.emit("error", err);
    }
    try {
      this.writer.abort(err);
    } catch {
      // Ignore
    }
  }
}

/**
 * Fallback Deflate - buffers all data, compresses at end
 */
class FallbackDeflate extends EventEmitter {
  private chunks: Uint8Array[] = [];
  private ended = false;

  constructor(_level: number) {
    super();
  }

  write(chunk: Uint8Array, callback?: (err?: Error | null) => void): boolean {
    if (this.ended) {
      const err = new Error("write after end");
      if (callback) {
        callback(err);
      } else {
        this.emit("error", err);
      }
      return false;
    }

    this.chunks.push(chunk);
    if (callback) {
      queueMicrotask(() => callback());
    }
    return true;
  }

  end(callback?: (err?: Error | null) => void): void {
    if (this.ended) {
      if (callback) {
        callback();
      }
      return;
    }
    this.ended = true;

    try {
      const totalLength = this.chunks.reduce((sum, c) => sum + c.length, 0);
      const data = new Uint8Array(totalLength);
      let offset = 0;
      for (const chunk of this.chunks) {
        data.set(chunk, offset);
        offset += chunk.length;
      }

      const compressed = deflateRawCompressed(data);
      this.emit("data", compressed);
      this.emit("end");
      if (callback) {
        callback();
      }
    } catch (err) {
      const error = err instanceof Error ? err : new Error(String(err));
      this.emit("error", error);
      if (callback) {
        callback(error);
      }
    }
  }

  destroy(err?: Error): void {
    this.ended = true;
    if (err) {
      this.emit("error", err);
    }
  }
}

/**
 * Create a streaming DEFLATE compressor
 */
export function createDeflateStream(
  options: StreamCompressOptions = {}
): TrueStreamingDeflate | FallbackDeflate {
  const level = options.level ?? 6;

  if (hasDeflateRaw()) {
    return new TrueStreamingDeflate(level);
  } else {
    return new FallbackDeflate(level);
  }
}

/**
 * Browser True Streaming Inflate using DecompressionStream API
 */
class TrueStreamingInflate extends EventEmitter {
  private decompressionStream: DecompressionStream;
  private writer: WritableStreamDefaultWriter<Uint8Array>;
  private reader: ReadableStreamDefaultReader<Uint8Array>;
  private readPromise: Promise<void>;
  private ended = false;

  constructor() {
    super();
    this.decompressionStream = new DecompressionStream("deflate-raw");
    this.writer =
      this.decompressionStream.writable.getWriter() as WritableStreamDefaultWriter<Uint8Array>;
    this.reader = this.decompressionStream.readable.getReader();
    this.readPromise = this._startReading();
  }

  private async _startReading(): Promise<void> {
    try {
      while (true) {
        const { value, done } = await this.reader.read();
        if (done) {
          break;
        }
        if (value) {
          this.emit("data", value);
        }
      }
      this.emit("end");
    } catch (err) {
      this.emit("error", err instanceof Error ? err : new Error(String(err)));
    }
  }

  write(chunk: Uint8Array, callback?: (err?: Error | null) => void): boolean {
    if (this.ended) {
      const err = new Error("write after end");
      if (callback) {
        callback(err);
      } else {
        this.emit("error", err);
      }
      return false;
    }

    this.writer
      .write(chunk)
      .then(() => {
        if (callback) {
          callback();
        }
      })
      .catch(err => {
        const error = err instanceof Error ? err : new Error(String(err));
        if (callback) {
          callback(error);
        } else {
          this.emit("error", error);
        }
      });

    return true;
  }

  end(callback?: (err?: Error | null) => void): void {
    if (this.ended) {
      if (callback) {
        callback();
      }
      return;
    }
    this.ended = true;

    this.writer
      .close()
      .then(() => this.readPromise)
      .then(() => {
        if (callback) {
          callback();
        }
      })
      .catch(err => {
        const error = err instanceof Error ? err : new Error(String(err));
        if (callback) {
          callback(error);
        } else {
          this.emit("error", error);
        }
      });
  }

  destroy(err?: Error): void {
    this.ended = true;
    if (err) {
      this.emit("error", err);
    }
    try {
      this.writer.abort(err);
    } catch {
      // Ignore
    }
  }
}

/**
 * Fallback Inflate - buffers all data, decompresses at end
 */
class FallbackInflate extends EventEmitter {
  private chunks: Uint8Array[] = [];
  private ended = false;

  constructor() {
    super();
  }

  write(chunk: Uint8Array, callback?: (err?: Error | null) => void): boolean {
    if (this.ended) {
      const err = new Error("write after end");
      if (callback) {
        callback(err);
      } else {
        this.emit("error", err);
      }
      return false;
    }

    this.chunks.push(chunk);
    if (callback) {
      queueMicrotask(() => callback());
    }
    return true;
  }

  end(callback?: (err?: Error | null) => void): void {
    if (this.ended) {
      if (callback) {
        callback();
      }
      return;
    }
    this.ended = true;

    try {
      const totalLength = this.chunks.reduce((sum, c) => sum + c.length, 0);
      const data = new Uint8Array(totalLength);
      let offset = 0;
      for (const chunk of this.chunks) {
        data.set(chunk, offset);
        offset += chunk.length;
      }

      const decompressed = inflateRaw(data);
      this.emit("data", decompressed);
      this.emit("end");
      if (callback) {
        callback();
      }
    } catch (err) {
      const error = err instanceof Error ? err : new Error(String(err));
      this.emit("error", error);
      if (callback) {
        callback(error);
      }
    }
  }

  destroy(err?: Error): void {
    this.ended = true;
    if (err) {
      this.emit("error", err);
    }
  }
}

/**
 * Create a streaming INFLATE decompressor
 */
export function createInflateStream(): TrueStreamingInflate | FallbackInflate {
  if (hasDeflateRaw()) {
    return new TrueStreamingInflate();
  } else {
    return new FallbackInflate();
  }
}
