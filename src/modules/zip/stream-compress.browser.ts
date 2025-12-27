/**
 * Browser True Streaming Compression
 *
 * Uses native CompressionStream("deflate-raw") for real chunk-by-chunk streaming.
 * Falls back to buffered compression if not supported.
 */

import { deflateRawCompressed } from "./deflate-fallback";

export interface StreamCompressOptions {
  level?: number;
}

// Cache the support check
let _hasDeflateRaw: boolean | null = null;

/**
 * Check if browser supports deflate-raw CompressionStream
 */
function hasDeflateRaw(): boolean {
  if (_hasDeflateRaw === null) {
    try {
      // @ts-expect-error - deflate-raw may not be typed
      new CompressionStream("deflate-raw");
      _hasDeflateRaw = true;
    } catch {
      _hasDeflateRaw = false;
    }
  }
  return _hasDeflateRaw;
}

/**
 * Create a DEFLATE stream using native CompressionStream API
 * This is TRUE streaming - compresses chunk by chunk
 */
export function createDeflateStream(_options: StreamCompressOptions = {}) {
  if (hasDeflateRaw()) {
    // Use native CompressionStream - true streaming
    // @ts-expect-error - deflate-raw may not be typed
    const compressionStream = new CompressionStream("deflate-raw");

    // Create a writer interface compatible with our streaming-zip.ts
    const writer = compressionStream.writable.getWriter();
    const reader = compressionStream.readable.getReader();

    const dataHandlers: ((chunk: Uint8Array) => void)[] = [];
    const endHandlers: (() => void)[] = [];
    const errorHandlers: ((err: Error) => void)[] = [];

    let ended = false;
    let streamEnded = false; // Track if stream has actually ended
    let readPromise: Promise<void> | null = null;

    // Start reading from the compression stream
    function startReading() {
      if (readPromise) {
        return;
      }

      readPromise = (async () => {
        try {
          while (true) {
            const { value, done } = await reader.read();
            if (done) {
              break;
            }
            if (value) {
              for (const handler of dataHandlers) {
                handler(value);
              }
            }
          }
          // Stream completed - call end handlers or mark as ended
          streamEnded = true;
          for (const handler of endHandlers) {
            handler();
          }
        } catch (err) {
          for (const handler of errorHandlers) {
            handler(err instanceof Error ? err : new Error(String(err)));
          }
        }
      })();
    }

    return {
      write(chunk: Uint8Array): boolean {
        if (ended) {
          return false;
        }
        writer.write(chunk);
        startReading();
        return true;
      },
      end(): void {
        if (ended) {
          return;
        }
        ended = true;
        writer.close();
        startReading();
      },
      on(event: string, handler: (...args: unknown[]) => void): void {
        if (event === "data") {
          dataHandlers.push(handler as (chunk: Uint8Array) => void);
        } else if (event === "end" || event === "finish") {
          // If stream already ended, call handler immediately
          if (streamEnded) {
            (handler as () => void)();
          } else {
            endHandlers.push(handler as () => void);
          }
        } else if (event === "error") {
          errorHandlers.push(handler as (err: Error) => void);
        }
      }
    };
  } else {
    // Fallback: buffer everything, compress at end
    const chunks: Uint8Array[] = [];
    const dataHandlers: ((chunk: Uint8Array) => void)[] = [];
    const endHandlers: (() => void)[] = [];

    return {
      write(chunk: Uint8Array): boolean {
        chunks.push(chunk);
        return true;
      },
      end(): void {
        // Concatenate all chunks
        const totalLength = chunks.reduce((sum, c) => sum + c.length, 0);
        const data = new Uint8Array(totalLength);
        let offset = 0;
        for (const chunk of chunks) {
          data.set(chunk, offset);
          offset += chunk.length;
        }

        // Compress and emit
        const compressed = deflateRawCompressed(data);
        for (const handler of dataHandlers) {
          handler(compressed);
        }
        for (const handler of endHandlers) {
          handler();
        }
      },
      on(event: string, handler: (...args: unknown[]) => void): void {
        if (event === "data") {
          dataHandlers.push(handler as (chunk: Uint8Array) => void);
        } else if (event === "end" || event === "finish") {
          endHandlers.push(handler as () => void);
        }
      }
    };
  }
}

/**
 * Create an INFLATE stream
 */
export function createInflateStream() {
  if (hasDeflateRaw()) {
    // @ts-expect-error - deflate-raw may not be typed
    const decompressionStream = new DecompressionStream("deflate-raw");
    const writer = decompressionStream.writable.getWriter();
    const reader = decompressionStream.readable.getReader();

    const dataHandlers: ((chunk: Uint8Array) => void)[] = [];
    const endHandlers: (() => void)[] = [];
    const errorHandlers: ((err: Error) => void)[] = [];

    let ended = false;
    let readPromise: Promise<void> | null = null;

    function startReading() {
      if (readPromise) {
        return;
      }

      readPromise = (async () => {
        try {
          while (true) {
            const { value, done } = await reader.read();
            if (done) {
              break;
            }
            if (value) {
              for (const handler of dataHandlers) {
                handler(value);
              }
            }
          }
          for (const handler of endHandlers) {
            handler();
          }
        } catch (err) {
          for (const handler of errorHandlers) {
            handler(err instanceof Error ? err : new Error(String(err)));
          }
        }
      })();
    }

    return {
      write(chunk: Uint8Array): boolean {
        if (ended) {
          return false;
        }
        writer.write(chunk);
        startReading();
        return true;
      },
      end(): void {
        if (ended) {
          return;
        }
        ended = true;
        writer.close();
        startReading();
      },
      on(event: string, handler: (...args: unknown[]) => void): void {
        if (event === "data") {
          dataHandlers.push(handler as (chunk: Uint8Array) => void);
        } else if (event === "end" || event === "finish") {
          endHandlers.push(handler as () => void);
        } else if (event === "error") {
          errorHandlers.push(handler as (err: Error) => void);
        }
      }
    };
  } else {
    throw new Error("DecompressionStream not supported");
  }
}
