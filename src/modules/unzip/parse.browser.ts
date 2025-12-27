/**
 * Unzipper parse module - Browser Version
 * Original source: https://github.com/ZJONSSON/node-unzipper
 * License: MIT
 *
 * Uses native DecompressionStream for true streaming decompression.
 */

import { PassThrough, Transform, pipeline } from "../stream/streams";
import { PullStream } from "./pull-stream";
import { NoopStream } from "./noop-stream";
import { bufferStream } from "./buffer-stream";
import { parseExtraField, type ExtraField } from "./parse-extra-field";
import { parseDateTime } from "./parse-datetime";
import { parse as parseBuffer } from "./parse-buffer";

/**
 * A Transform stream that wraps browser's native DecompressionStream.
 * Provides TRUE streaming decompression - data is decompressed as it flows through.
 */
class BrowserInflateRawStream extends Transform {
  private decompressionStream: DecompressionStream;
  private writer: WritableStreamDefaultWriter<Uint8Array>;
  private reader: ReadableStreamDefaultReader<Uint8Array>;
  private reading: boolean = false;
  private writeClosed: boolean = false;

  constructor() {
    super();
    this.decompressionStream = new DecompressionStream("deflate-raw");
    this.writer =
      this.decompressionStream.writable.getWriter() as WritableStreamDefaultWriter<Uint8Array>;
    this.reader = this.decompressionStream.readable.getReader();

    // Start reading from decompression stream
    this._startReading();
  }

  private async _startReading(): Promise<void> {
    if (this.reading) {
      return;
    }
    this.reading = true;

    try {
      while (true) {
        const { done, value } = await this.reader.read();
        if (done) {
          break;
        }
        // Push decompressed data downstream (true streaming!)
        this.push(value);
      }
    } catch (err) {
      this.destroy(err as Error);
    }
  }

  _transform(chunk: Uint8Array, _encoding: string, callback: (err?: Error | null) => void): void {
    // Write compressed data to DecompressionStream (true streaming!)
    this.writer
      .write(chunk)
      .then(() => callback())
      .catch(callback);
  }

  _flush(callback: (err?: Error | null) => void): void {
    if (this.writeClosed) {
      callback();
      return;
    }
    this.writeClosed = true;

    // Close the writer to signal end of compressed data
    this.writer
      .close()
      .then(() => {
        // Wait a tick to ensure all decompressed data is read
        setTimeout(() => callback(), 0);
      })
      .catch(callback);
  }

  _destroy(err: Error | null, callback: (err: Error | null) => void): void {
    if (!this.writeClosed) {
      this.writer.abort(err || undefined).catch(() => {});
    }
    this.reader.cancel(err || undefined).catch(() => {});
    callback(err);
  }
}

/**
 * Creates an InflateRaw stream using native DecompressionStream.
 * TRUE streaming - decompresses data as it flows through.
 */
function createInflateRaw(): Transform {
  return new BrowserInflateRawStream();
}

/**
 * Write a 32-bit unsigned integer to Uint8Array in little-endian format
 */
function writeUInt32LE(value: number): Uint8Array {
  const arr = new Uint8Array(4);
  const view = new DataView(arr.buffer);
  view.setUint32(0, value, true);
  return arr;
}

/**
 * Read a 32-bit unsigned integer from Uint8Array in little-endian format
 */
function readUInt32LE(arr: Uint8Array, offset: number): number {
  const view = new DataView(arr.buffer, arr.byteOffset, arr.byteLength);
  return view.getUint32(offset, true);
}

const endDirectorySignature = writeUInt32LE(0x06054b50);

export interface ParseOptions {
  verbose?: boolean;
  forceStream?: boolean;
}

export interface CrxHeader {
  version: number | null;
  pubKeyLength: number | null;
  signatureLength: number | null;
  publicKey?: Uint8Array;
  signature?: Uint8Array;
}

export interface EntryVars {
  versionsNeededToExtract: number | null;
  flags: number | null;
  compressionMethod: number | null;
  lastModifiedTime: number | null;
  lastModifiedDate: number | null;
  crc32: number | null;
  compressedSize: number;
  uncompressedSize: number;
  fileNameLength: number | null;
  extraFieldLength: number | null;
  lastModifiedDateTime?: Date;
  crxHeader?: CrxHeader;
}

export interface EntryProps {
  path: string;
  pathBuffer: Uint8Array;
  flags: {
    isUnicode: boolean;
  };
}

export interface ZipEntry extends PassThrough {
  path: string;
  props: EntryProps;
  type: "Directory" | "File";
  vars: EntryVars;
  extra: ExtraField;
  size?: number;
  __autodraining?: boolean;
  autodrain: () => NoopStream & { promise: () => Promise<void> };
  buffer: () => Promise<Uint8Array>;
}

export class Parse extends PullStream {
  private _opts: ParseOptions;
  crxHeader?: CrxHeader;
  reachedCD?: boolean;

  constructor(opts: ParseOptions = {}) {
    super();
    this._opts = opts;

    this.on("finish", () => {
      this.emit("end");
      this.emit("close");
    });

    this._readRecord().catch((e: Error) => {
      if (!this.__emittedError || this.__emittedError !== e) {
        this.emit("error", e);
      }
    });
  }

  private async _readRecord(): Promise<void> {
    const data = await this.pull(4);
    if (data.length === 0) {
      return;
    }

    const signature = readUInt32LE(data, 0);

    if (signature === 0x34327243) {
      const shouldLoop = await this._readCrxHeader();
      if (shouldLoop) {
        return this._readRecord();
      }
      return;
    }
    if (signature === 0x04034b50) {
      const shouldLoop = await this._readFile();
      if (shouldLoop) {
        return this._readRecord();
      }
      return;
    } else if (signature === 0x02014b50) {
      this.reachedCD = true;
      const shouldLoop = await this._readCentralDirectoryFileHeader();
      if (shouldLoop) {
        return this._readRecord();
      }
      return;
    } else if (signature === 0x06054b50) {
      await this._readEndOfCentralDirectoryRecord();
      return;
    } else if (this.reachedCD) {
      // _readEndOfCentralDirectoryRecord expects the EOCD
      // signature to be consumed so set includeEof=true
      const includeEof = true;
      await this.pull(endDirectorySignature, includeEof);
      await this._readEndOfCentralDirectoryRecord();
      return;
    } else {
      this.emit("error", new Error("invalid signature: 0x" + signature.toString(16)));
    }
  }

  private async _readCrxHeader(): Promise<boolean> {
    const data = await this.pull(12);
    this.crxHeader = parseBuffer(data, [
      ["version", 4],
      ["pubKeyLength", 4],
      ["signatureLength", 4]
    ]) as unknown as CrxHeader;

    const keyAndSig = await this.pull(
      (this.crxHeader.pubKeyLength || 0) + (this.crxHeader.signatureLength || 0)
    );
    this.crxHeader.publicKey = keyAndSig.subarray(0, this.crxHeader.pubKeyLength || 0);
    this.crxHeader.signature = keyAndSig.subarray(this.crxHeader.pubKeyLength || 0);
    this.emit("crx-header", this.crxHeader);
    return true;
  }

  private async _readFile(): Promise<boolean> {
    const data = await this.pull(26);
    const vars = parseBuffer(data, [
      ["versionsNeededToExtract", 2],
      ["flags", 2],
      ["compressionMethod", 2],
      ["lastModifiedTime", 2],
      ["lastModifiedDate", 2],
      ["crc32", 4],
      ["compressedSize", 4],
      ["uncompressedSize", 4],
      ["fileNameLength", 2],
      ["extraFieldLength", 2]
    ]) as unknown as EntryVars;

    vars.lastModifiedDateTime = parseDateTime(
      vars.lastModifiedDate || 0,
      vars.lastModifiedTime || 0
    );

    if (this.crxHeader) {
      vars.crxHeader = this.crxHeader;
    }

    const fileNameBuffer = await this.pull(vars.fileNameLength || 0);
    const fileName = new TextDecoder().decode(fileNameBuffer);
    const entry = new PassThrough() as ZipEntry;
    let __autodraining = false;

    entry.autodrain = function () {
      __autodraining = true;
      const draining = entry.pipe(new NoopStream()) as NoopStream & {
        promise: () => Promise<void>;
      };
      draining.promise = function () {
        return new Promise<void>((resolve, reject) => {
          draining.on("finish", resolve);
          draining.on("error", reject);
        });
      };
      return draining;
    };

    entry.buffer = function () {
      return bufferStream(entry);
    };

    entry.path = fileName;
    entry.props = {
      path: fileName,
      pathBuffer: fileNameBuffer,
      flags: {
        isUnicode: ((vars.flags || 0) & 0x800) !== 0
      }
    };
    entry.type = vars.uncompressedSize === 0 && /[/\\]$/.test(fileName) ? "Directory" : "File";

    if (this._opts.verbose) {
      if (entry.type === "Directory") {
        console.log("   creating:", fileName);
      } else if (entry.type === "File") {
        if (vars.compressionMethod === 0) {
          console.log(" extracting:", fileName);
        } else {
          console.log("  inflating:", fileName);
        }
      }
    }

    const extraFieldData = await this.pull(vars.extraFieldLength || 0);
    const extra = parseExtraField(extraFieldData, vars);

    entry.vars = vars;
    entry.extra = extra;

    if (this._opts.forceStream) {
      this.push(entry);
    } else {
      this.emit("entry", entry);

      const state = (this as any)._readableState;
      if (state.pipesCount || (state.pipes && state.pipes.length)) {
        this.push(entry);
      }
    }

    if (this._opts.verbose) {
      console.log({
        filename: fileName,
        vars: vars,
        extra: extra
      });
    }

    const fileSizeKnown = !((vars.flags || 0) & 0x08) || vars.compressedSize > 0;
    let eof: number | Uint8Array;

    entry.__autodraining = __autodraining; // expose __autodraining for test purposes
    const inflater =
      vars.compressionMethod && !__autodraining ? createInflateRaw() : new PassThrough();

    if (fileSizeKnown) {
      entry.size = vars.uncompressedSize;
      eof = vars.compressedSize;
    } else {
      eof = writeUInt32LE(0x08074b50);
    }

    return new Promise<boolean>((resolve, reject) => {
      pipeline(this.stream(eof), inflater, entry)
        .then(() => {
          return fileSizeKnown
            ? resolve(fileSizeKnown)
            : this._processDataDescriptor(entry).then(resolve).catch(reject);
        })
        .catch(reject);
    });
  }

  private async _processDataDescriptor(entry: ZipEntry): Promise<boolean> {
    const data = await this.pull(16);
    const vars = parseBuffer(data, [
      ["dataDescriptorSignature", 4],
      ["crc32", 4],
      ["compressedSize", 4],
      ["uncompressedSize", 4]
    ]);

    entry.size = vars.uncompressedSize || 0;
    return true;
  }

  private async _readCentralDirectoryFileHeader(): Promise<boolean> {
    const data = await this.pull(42);
    const vars = parseBuffer(data, [
      ["versionMadeBy", 2],
      ["versionsNeededToExtract", 2],
      ["flags", 2],
      ["compressionMethod", 2],
      ["lastModifiedTime", 2],
      ["lastModifiedDate", 2],
      ["crc32", 4],
      ["compressedSize", 4],
      ["uncompressedSize", 4],
      ["fileNameLength", 2],
      ["extraFieldLength", 2],
      ["fileCommentLength", 2],
      ["diskNumber", 2],
      ["internalFileAttributes", 2],
      ["externalFileAttributes", 4],
      ["offsetToLocalFileHeader", 4]
    ]);

    await this.pull(vars.fileNameLength || 0);
    await this.pull(vars.extraFieldLength || 0);
    await this.pull(vars.fileCommentLength || 0);

    return true;
  }

  private async _readEndOfCentralDirectoryRecord(): Promise<void> {
    const data = await this.pull(18);
    const vars = parseBuffer(data, [
      ["diskNumber", 2],
      ["diskStart", 2],
      ["numberOfRecordsOnDisk", 2],
      ["numberOfRecords", 2],
      ["sizeOfCentralDirectory", 4],
      ["offsetToStartOfCentralDirectory", 4],
      ["commentLength", 2]
    ]);

    await this.pull(vars.commentLength || 0);
    this.end();
    this.push(null);
  }

  promise(): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      this.on("finish", resolve);
      this.on("error", reject);
    });
  }
}

export function createParse(opts?: ParseOptions): Parse {
  return new Parse(opts);
}
