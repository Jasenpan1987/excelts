import events from "events";
import { StreamingZip, ZipDeflateFile } from "../modules/zip/index";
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

// =============================================================================
// The ZipWriter class
// Packs streamed data into an output zip stream
// Uses TRUE STREAMING: data is compressed chunk by chunk, not buffered
class ZipWriter extends events.EventEmitter {
  private stream: InstanceType<typeof StreamBuf>;
  private streamingZip: StreamingZip;
  private finalized = false;
  private level: CompressionLevel;

  // Queue for sequential file processing (files are processed one at a time)
  private fileQueue: Array<{ data: Uint8Array; name: string }> = [];
  private processing = false;
  private activeFile: ZipDeflateFile | null = null;

  constructor(options?: ZipWriterOptions) {
    super();

    // Determine compression level:
    // - STORE mode = 0 (no compression)
    // - DEFLATE mode = user level or default 1 (fast compression)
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
      this.stream.write(Buffer.from(data));
      if (final) {
        this.stream.end();
        this.emit("finish");
      }
    });
  }

  append(data: any, options: AppendOptions): void {
    let buffer: Uint8Array;

    if (Object.prototype.hasOwnProperty.call(options, "base64") && options.base64) {
      // Decode base64 data - Buffer.from works in both Node.js and browser (via polyfill)
      const base64Data = typeof data === "string" ? data : data.toString();
      buffer = Buffer.from(base64Data, "base64");
    } else if (typeof data === "string") {
      // Convert string to Buffer - works in both environments
      buffer = Buffer.from(data, "utf8");
    } else if (Buffer.isBuffer(data)) {
      // Buffer extends Uint8Array, can use it directly - no copy needed
      buffer = data;
    } else if (ArrayBuffer.isView(data)) {
      // Handle typed arrays - create view without copy
      buffer = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    } else if (data instanceof ArrayBuffer) {
      // Handle ArrayBuffer directly
      buffer = new Uint8Array(data);
    } else {
      // Assume it's already a Uint8Array or compatible type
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
          // Use setImmediate/setTimeout to avoid stack overflow on many files
          setImmediate(() => this._processQueue());
        } else {
          // Continue pushing chunks asynchronously to allow streaming
          setImmediate(pushNextChunk);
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
          setImmediate(checkComplete);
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

export { ZipWriter };
