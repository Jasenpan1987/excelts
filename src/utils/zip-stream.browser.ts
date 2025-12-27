/**
 * ZipWriter - Browser Version
 *
 * TRUE STREAMING ZIP writer that supports:
 * 1. append() - Legacy API for small data (kept for compatibility)
 * 2. file() - TRUE STREAMING API that returns a writable file stream
 *
 * Uses native CompressionStream API for true streaming compression.
 * Falls back to buffered compression on older browsers.
 *
 * Usage for true streaming:
 * ```ts
 * const zip = new ZipWriter();
 *
 * // True streaming - data flows through without buffering
 * const fileStream = zip.file("large-file.txt");
 * fileStream.write(chunk1);
 * fileStream.write(chunk2);
 * fileStream.end();
 *
 * await zip.finalize();
 * const buffer = await zip.toBuffer();
 * ```
 */

import { StreamingZip, ZipDeflateFile } from "../modules/zip/streaming-zip.browser";
import { StreamBuf } from "./stream-buf";

// =============================================================================
// Types
// =============================================================================

interface ZipWriterOptions {
  /** Compression method: "DEFLATE" (default) or "STORE" (no compression) */
  compression?: "DEFLATE" | "STORE";
  compressionOptions?: {
    /** Compression level 0-9: 0=none, 1=fast (default), 9=best */
    level?: number;
  };
}

interface AppendOptions {
  name: string;
  base64?: boolean;
}

type CompressionLevel = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;
type EventCallback = (...args: any[]) => void;

// Helper function for base64 decoding in browser
function base64ToUint8Array(base64: string): Uint8Array {
  const binaryString = atob(base64);
  const bytes = new Uint8Array(binaryString.length);
  for (let i = 0; i < binaryString.length; i++) {
    bytes[i] = binaryString.charCodeAt(i);
  }
  return bytes;
}

// =============================================================================
// ZipFileStream - A writable stream for a single file in the ZIP
// =============================================================================

/**
 * A writable stream for a single file in the ZIP archive.
 * Data written to this stream is compressed and written to the ZIP in real-time.
 */
class ZipFileStream {
  private _file: ZipDeflateFile;
  private _ended = false;
  private _onFinish: () => void;
  private _events: Map<string, EventCallback[]> = new Map();

  constructor(file: ZipDeflateFile, onFinish: () => void) {
    this._file = file;
    this._onFinish = onFinish;
  }

  // Event emitter methods
  on(event: string, callback: EventCallback): this {
    const callbacks = this._events.get(event) || [];
    callbacks.push(callback);
    this._events.set(event, callbacks);
    return this;
  }

  emit(event: string, ...args: any[]): boolean {
    const callbacks = this._events.get(event) || [];
    callbacks.forEach(cb => cb(...args));
    return callbacks.length > 0;
  }

  /**
   * Write a chunk of data to the file.
   * Data is immediately compressed and output - TRUE STREAMING!
   */
  write(chunk: Uint8Array | string): boolean {
    if (this._ended) {
      throw new Error("Cannot write to ended ZipFileStream");
    }

    let data: Uint8Array;
    if (typeof chunk === "string") {
      data = new TextEncoder().encode(chunk);
    } else {
      data = chunk;
    }

    // Push to the deflate stream - this triggers immediate compression
    this._file.push(data, false);
    return true;
  }

  /**
   * End the file stream.
   * Flushes any remaining compressed data and writes the data descriptor.
   */
  async end(chunk?: Uint8Array | string): Promise<void> {
    if (this._ended) {
      return;
    }
    this._ended = true;

    if (chunk !== undefined) {
      let data: Uint8Array;
      if (typeof chunk === "string") {
        data = new TextEncoder().encode(chunk);
      } else {
        data = chunk;
      }
      this._file.push(data, true);
    } else {
      // Push empty final chunk to trigger end
      this._file.push(new Uint8Array(0), true);
    }

    // Wait for async compression to complete and data descriptor to be written
    await this._file.complete();

    this.emit("finish");
    this._onFinish();
  }

  /**
   * Pipe from a ReadableStream (Web Streams API).
   * This is the recommended way to stream large files in browser.
   */
  async pipeFrom(source: ReadableStream<Uint8Array>): Promise<void> {
    const reader = source.getReader();

    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) {
          break;
        }
        if (value) {
          this.write(value);
        }
      }
      this.end();
    } finally {
      reader.releaseLock();
    }
  }
}

// =============================================================================
// ZipWriter - Main class (Browser version)
// =============================================================================

/**
 * TRUE STREAMING ZIP writer for browsers.
 *
 * Supports two modes:
 * 1. append() - For small data that's already in memory
 * 2. file() - For true streaming of large files
 */
class ZipWriter {
  private stream: StreamBuf;
  private streamingZip: StreamingZip;
  private finalized = false;
  private level: CompressionLevel;
  private events: Map<string, EventCallback[]> = new Map();

  // File processing state
  private pendingFiles: Array<{ resolve: () => void }> = [];
  private activeFile: ZipFileStream | null = null;

  constructor(options?: ZipWriterOptions) {
    this.level =
      options?.compression === "STORE"
        ? 0
        : (Math.max(0, Math.min(9, options?.compressionOptions?.level ?? 1)) as CompressionLevel);

    this.stream = new StreamBuf();

    // Create StreamingZip with callback that writes to our output stream
    this.streamingZip = new StreamingZip((err, data, final) => {
      if (err) {
        this.emit("error", err);
        return;
      }
      // Write chunk immediately - TRUE STREAMING!
      const chunk = new Uint8Array(data);
      this.stream.write(chunk);
      // Emit data event for listeners
      this.emit("data", chunk);
      if (final) {
        this.stream.end();
        this.emit("finish");
      }
    });
  }

  // Event emitter methods
  on(event: string, callback: EventCallback): this {
    const callbacks = this.events.get(event) || [];
    callbacks.push(callback);
    this.events.set(event, callbacks);
    return this;
  }

  once(event: string, callback: EventCallback): this {
    const onceCallback = (...args: any[]) => {
      this.off(event, onceCallback);
      callback(...args);
    };
    return this.on(event, onceCallback);
  }

  off(event: string, callback: EventCallback): this {
    const callbacks = this.events.get(event) || [];
    const index = callbacks.indexOf(callback);
    if (index !== -1) {
      callbacks.splice(index, 1);
    }
    return this;
  }

  emit(event: string, ...args: any[]): boolean {
    const callbacks = this.events.get(event) || [];
    callbacks.forEach(cb => cb(...args));
    return callbacks.length > 0;
  }

  removeListener(event: string, callback: EventCallback): this {
    return this.off(event, callback);
  }

  // ===========================================================================
  // TRUE STREAMING API
  // ===========================================================================

  /**
   * Create a writable stream for a new file in the ZIP.
   * This is the TRUE STREAMING API - data flows through without buffering.
   *
   * @param name - File name/path in the ZIP
   * @returns A writable stream for the file
   *
   * @example
   * ```ts
   * const fileStream = zip.file("data.txt");
   * fileStream.write("Hello ");
   * fileStream.write("World!");
   * fileStream.end();
   * ```
   */
  file(name: string): ZipFileStream {
    if (this.finalized) {
      throw new Error("Cannot add files after finalize()");
    }

    // Create the underlying ZipDeflateFile
    const zipFile = new ZipDeflateFile(name, { level: this.level });

    // Add to StreamingZip
    this.streamingZip.add(zipFile);

    // Create the writable stream wrapper
    const fileStream = new ZipFileStream(zipFile, () => {
      // Called when file stream ends
      this.activeFile = null;
      this._processNextPending();
    });

    this.activeFile = fileStream;
    return fileStream;
  }

  /**
   * Stream from a ReadableStream directly into a ZIP file.
   * Convenience method that combines file() and pipeFrom().
   *
   * @param name - File name/path in the ZIP
   * @param source - ReadableStream to pipe from
   */
  async streamFile(name: string, source: ReadableStream<Uint8Array>): Promise<void> {
    const fileStream = this.file(name);
    await fileStream.pipeFrom(source);
  }

  // ===========================================================================
  // LEGACY API (for compatibility)
  // ===========================================================================

  /**
   * Append data to the ZIP (legacy API).
   * For true streaming of large files, use file() instead.
   *
   * @param data - Data to add (string, ArrayBuffer, or Uint8Array)
   * @param options - Options including file name
   */
  async append(data: any, options: AppendOptions): Promise<void> {
    let buffer: Uint8Array;

    if (Object.prototype.hasOwnProperty.call(options, "base64") && options.base64) {
      const base64Data = typeof data === "string" ? data : String(data);
      buffer = base64ToUint8Array(base64Data);
    } else if (typeof data === "string") {
      buffer = new TextEncoder().encode(data);
    } else if (data instanceof Uint8Array) {
      buffer = data;
    } else if (ArrayBuffer.isView(data)) {
      buffer = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    } else if (data instanceof ArrayBuffer) {
      buffer = new Uint8Array(data);
    } else {
      buffer = data;
    }

    // Use the streaming API internally
    const fileStream = this.file(options.name);

    // For the legacy API, we write in chunks to allow streaming compression
    const CHUNK_SIZE = 64 * 1024;

    if (buffer.length <= CHUNK_SIZE) {
      await fileStream.end(buffer);
    } else {
      // Stream in chunks
      let offset = 0;
      while (offset < buffer.length) {
        const remaining = buffer.length - offset;
        const chunkSize = Math.min(CHUNK_SIZE, remaining);
        const chunk = buffer.subarray(offset, offset + chunkSize);
        offset += chunkSize;

        if (offset >= buffer.length) {
          await fileStream.end(chunk);
        } else {
          fileStream.write(chunk);
        }
      }
    }
  }

  private _processNextPending(): void {
    if (this.pendingFiles.length > 0) {
      const pending = this.pendingFiles.shift()!;
      pending.resolve();
    }
  }

  // ===========================================================================
  // Finalization
  // ===========================================================================

  /**
   * Finalize the ZIP archive.
   * Writes the central directory and end-of-central-directory record.
   */
  async finalize(): Promise<void> {
    if (this.finalized) {
      return;
    }
    this.finalized = true;

    // Wait for any active file to complete
    while (this.activeFile) {
      await new Promise(resolve => setTimeout(resolve, 0));
    }

    // End the streaming zip - this writes central directory
    this.streamingZip.end();
  }

  // ===========================================================================
  // Stream interface (for reading output)
  // ===========================================================================

  push(chunk: any): boolean {
    return this.stream.push(chunk);
  }

  read(size?: number): any {
    return this.stream.read(size);
  }

  setEncoding(encoding: string): any {
    return this.stream.setEncoding(encoding);
  }

  pause(): any {
    return this.stream.pause();
  }

  resume(): any {
    return this.stream.resume();
  }

  isPaused(): boolean {
    return this.stream.isPaused();
  }

  pipe(destination: any): any {
    return this.stream.pipe(destination);
  }

  unpipe(destination?: any): void {
    return this.stream.unpipe(destination);
  }

  unshift(): void {
    return this.stream.unshift();
  }

  wrap(): void {
    return this.stream.wrap();
  }
}

// =============================================================================
// Exports
// =============================================================================

export { ZipWriter, ZipFileStream };
