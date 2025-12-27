import { StreamingZip, ZipDeflateFile } from "../modules/zip/streaming-zip.browser";
import { StreamBuf } from "./stream-buf";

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
// The ZipWriter class - Browser version without Node.js events dependency
// Packs streamed data into an output zip stream
// Uses TRUE STREAMING: data is compressed chunk by chunk, not buffered
class ZipWriter {
  private stream: StreamBuf;
  private streamingZip: StreamingZip;
  private finalized = false;
  private level: CompressionLevel;
  private events: Map<string, EventCallback[]> = new Map();

  // Queue for sequential file processing (files are processed one at a time)
  private fileQueue: Array<{ data: Uint8Array; name: string }> = [];
  private processing = false;
  private activeFile: ZipDeflateFile | null = null;

  constructor(options?: ZipWriterOptions) {
    this.level =
      options?.compression === "STORE"
        ? 0
        : (Math.max(0, Math.min(9, options?.compressionOptions?.level ?? 1)) as CompressionLevel);

    this.stream = new StreamBuf();

    // Create StreamingZip with callback that writes to our stream
    this.streamingZip = new StreamingZip((err, data, final) => {
      if (err) {
        this.emit("error", err);
        return;
      }
      // Write chunk immediately to output stream - TRUE STREAMING!
      this.stream.write(new Uint8Array(data));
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

  append(data: any, options: AppendOptions): void {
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

    // Queue the file for processing
    this.fileQueue.push({ data: buffer, name: options.name });

    // Start processing if not already
    if (!this.processing) {
      this._processQueue();
    }
  }

  private _processQueue(): void {
    if (this.fileQueue.length === 0) {
      this.processing = false;
      return;
    }

    this.processing = true;
    const { data, name } = this.fileQueue.shift()!;

    // Create a ZipDeflateFile for TRUE STREAMING compression
    const file = new ZipDeflateFile(name, { level: this.level });
    this.activeFile = file;

    // Add file to streaming zip
    this.streamingZip.add(file);

    // Stream the data in chunks for true streaming
    // This allows compression to happen chunk by chunk
    const CHUNK_SIZE = 64 * 1024; // 64KB chunks

    if (data.length <= CHUNK_SIZE) {
      // Small file: push all at once
      file.push(data, true);
      this.activeFile = null;
      this._processQueue();
    } else {
      // Large file: push in chunks for true streaming
      let offset = 0;

      const pushNextChunk = () => {
        const remaining = data.length - offset;
        const chunkSize = Math.min(CHUNK_SIZE, remaining);
        const chunk = data.subarray(offset, offset + chunkSize);
        offset += chunkSize;

        const isFinal = offset >= data.length;
        file.push(chunk, isFinal);

        if (isFinal) {
          this.activeFile = null;
          // Use setTimeout to avoid stack overflow on many files
          setTimeout(() => this._processQueue(), 0);
        } else {
          // Continue pushing chunks asynchronously to allow streaming
          setTimeout(pushNextChunk, 0);
        }
      };

      pushNextChunk();
    }
  }

  push(chunk: any): boolean {
    return this.stream.push(chunk);
  }

  async finalize(): Promise<void> {
    if (this.finalized) {
      return;
    }
    this.finalized = true;

    // Wait for all files to be processed
    await new Promise<void>(resolve => {
      const checkComplete = () => {
        if (!this.processing && this.fileQueue.length === 0 && !this.activeFile) {
          resolve();
        } else {
          setTimeout(checkComplete, 0);
        }
      };
      checkComplete();
    });

    // End the streaming zip - this writes central directory
    this.streamingZip.end();
  }

  // ==========================================================================
  // Stream.Readable interface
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

export { ZipWriter };
