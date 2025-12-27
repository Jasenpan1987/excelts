/**
 * ZipWriter - Node.js Version
 *
 * TRUE STREAMING ZIP writer that supports:
 * 1. append() - Legacy API for small data (kept for compatibility)
 * 2. file() - TRUE STREAMING API that returns a writable file stream
 *
 * Usage for true streaming:
 * ```ts
 * const zip = new ZipWriter();
 * zip.pipe(outputStream);
 *
 * // True streaming - data flows through without buffering
 * const fileStream = zip.file("large-file.txt");
 * sourceStream.pipe(fileStream);
 * // or manually:
 * fileStream.write(chunk1);
 * fileStream.write(chunk2);
 * fileStream.end();
 *
 * await zip.finalize();
 * ```
 */

import events from "events";
import { StreamingZip, ZipDeflateFile } from "../modules/zip/index";
import { StreamBuf } from "./stream-buf";
import type { Readable } from "stream";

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

// =============================================================================
// ZipFileStream - A writable stream for a single file in the ZIP
// =============================================================================

/**
 * A writable stream for a single file in the ZIP archive.
 * Data written to this stream is compressed and written to the ZIP in real-time.
 */
class ZipFileStream extends events.EventEmitter {
  private _file: ZipDeflateFile;
  private _ended = false;
  private _onFinish: () => void;

  constructor(file: ZipDeflateFile, onFinish: () => void) {
    super();
    this._file = file;
    this._onFinish = onFinish;
  }

  /**
   * Write a chunk of data to the file.
   * Data is immediately compressed and output - TRUE STREAMING!
   */
  write(chunk: Uint8Array | Buffer | string): boolean {
    if (this._ended) {
      throw new Error("Cannot write to ended ZipFileStream");
    }

    let data: Uint8Array;
    if (typeof chunk === "string") {
      data = Buffer.from(chunk, "utf8");
    } else if (Buffer.isBuffer(chunk)) {
      data = chunk;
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
  end(chunk?: Uint8Array | Buffer | string): void {
    if (this._ended) {
      return;
    }
    this._ended = true;

    if (chunk !== undefined) {
      let data: Uint8Array;
      if (typeof chunk === "string") {
        data = Buffer.from(chunk, "utf8");
      } else if (Buffer.isBuffer(chunk)) {
        data = chunk;
      } else {
        data = chunk;
      }
      this._file.push(data, true);
    } else {
      // Push empty final chunk to trigger end
      this._file.push(new Uint8Array(0), true);
    }

    this.emit("finish");
    this._onFinish();
  }

  /**
   * Pipe a readable stream into this file stream.
   * This is the recommended way to stream large files.
   */
  pipeFrom(source: Readable): Promise<void> {
    return new Promise((resolve, reject) => {
      source.on("data", (chunk: Buffer) => {
        this.write(chunk);
      });

      source.on("end", () => {
        this.end();
        resolve();
      });

      source.on("error", err => {
        reject(err);
      });
    });
  }
}

// =============================================================================
// ZipWriter - Main class
// =============================================================================

/**
 * TRUE STREAMING ZIP writer.
 *
 * Supports two modes:
 * 1. append() - For small data that's already in memory
 * 2. file() - For true streaming of large files
 */
class ZipWriter extends events.EventEmitter {
  private stream: InstanceType<typeof StreamBuf>;
  private streamingZip: StreamingZip;
  private finalized = false;
  private level: CompressionLevel;

  // File processing state
  private pendingFiles: Array<{ resolve: () => void }> = [];
  private activeFile: ZipFileStream | null = null;

  constructor(options?: ZipWriterOptions) {
    super();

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
      this.stream.write(Buffer.from(data));
      if (final) {
        this.stream.end();
        this.emit("finish");
      }
    });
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
   *
   * // Or pipe from a readable stream:
   * const fileStream = zip.file("large-file.bin");
   * await fileStream.pipeFrom(fs.createReadStream("input.bin"));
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
   * Stream a readable source directly into a ZIP file.
   * Convenience method that combines file() and pipeFrom().
   *
   * @param name - File name/path in the ZIP
   * @param source - Readable stream to pipe from
   *
   * @example
   * ```ts
   * await zip.streamFile("large-data.bin", fs.createReadStream("input.bin"));
   * ```
   */
  async streamFile(name: string, source: Readable): Promise<void> {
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
   * @param data - Data to add (string, Buffer, or Uint8Array)
   * @param options - Options including file name
   */
  append(data: any, options: AppendOptions): void {
    let buffer: Uint8Array;

    if (Object.prototype.hasOwnProperty.call(options, "base64") && options.base64) {
      const base64Data = typeof data === "string" ? data : data.toString();
      buffer = Buffer.from(base64Data, "base64");
    } else if (typeof data === "string") {
      buffer = Buffer.from(data, "utf8");
    } else if (Buffer.isBuffer(data)) {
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
      fileStream.end(buffer);
    } else {
      // Stream in chunks
      let offset = 0;
      while (offset < buffer.length) {
        const remaining = buffer.length - offset;
        const chunkSize = Math.min(CHUNK_SIZE, remaining);
        const chunk = buffer.subarray(offset, offset + chunkSize);
        offset += chunkSize;

        if (offset >= buffer.length) {
          fileStream.end(chunk);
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
   * Wait for a file to be added (when there's already an active file).
   * This is used internally to ensure files are processed sequentially.
   */
  private _waitForSlot(): Promise<void> {
    if (!this.activeFile) {
      return Promise.resolve();
    }

    return new Promise(resolve => {
      this.pendingFiles.push({ resolve });
    });
  }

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
      await new Promise(resolve => setImmediate(resolve));
    }

    // End the streaming zip - this writes central directory
    this.streamingZip.end();
  }

  // ===========================================================================
  // Stream interface (for piping output)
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

  pipe(destination: any, _options?: any): any {
    return this.stream.pipe(destination);
  }

  unpipe(destination?: any): any {
    return this.stream.unpipe(destination);
  }

  unshift(_chunk?: any): any {
    return this.stream.unshift();
  }

  wrap(_stream?: any): any {
    return this.stream.wrap();
  }
}

// =============================================================================
// Exports
// =============================================================================

export { ZipWriter, ZipFileStream };
