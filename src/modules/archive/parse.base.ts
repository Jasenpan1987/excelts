import { parseDosDateTimeUTC, resolveZipLastModifiedDateFromUnixSeconds } from "./utils/timestamps";
import { Duplex, PassThrough, Transform, concatUint8Arrays, type Readable } from "../stream";
import { parse as parseBuffer } from "./utils/parse-buffer";
import { ByteQueue } from "./byte-queue";
import { indexOfUint8ArrayPattern } from "./utils/bytes";
import { parseExtendedTimestampMtimeUnixSeconds } from "./utils/zip-extra";

// Shared parseBuffer() formats
export const CRX_HEADER_FORMAT: [string, number][] = [
  ["version", 4],
  ["pubKeyLength", 4],
  ["signatureLength", 4]
];

export const LOCAL_FILE_HEADER_FORMAT: [string, number][] = [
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
];

export const DATA_DESCRIPTOR_FORMAT: [string, number][] = [
  ["dataDescriptorSignature", 4],
  ["crc32", 4],
  ["compressedSize", 4],
  ["uncompressedSize", 4]
];

export const CENTRAL_DIRECTORY_FILE_HEADER_FORMAT: [string, number][] = [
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
];

export const END_OF_CENTRAL_DIRECTORY_FORMAT: [string, number][] = [
  ["diskNumber", 2],
  ["diskStart", 2],
  ["numberOfRecordsOnDisk", 2],
  ["numberOfRecords", 2],
  ["sizeOfCentralDirectory", 4],
  ["offsetToStartOfCentralDirectory", 4],
  ["commentLength", 2]
];

// Shared entry metadata helpers
export interface ZipEntryVarsMeta {
  flags: number | null;
  uncompressedSize: number;
  lastModifiedDate: number | null;
  lastModifiedTime: number | null;
}

export interface ZipVars {
  uncompressedSize: number;
  compressedSize: number;
  offsetToLocalFileHeader?: number;
}

export interface ZipExtraFields {
  uncompressedSize?: number;
  compressedSize?: number;
  offsetToLocalFileHeader?: number;
  /** Info-ZIP extended timestamp (0x5455) mtime, Unix seconds (UTC). */
  mtimeUnixSeconds?: number;
}

export interface ZipEntryPropsMeta {
  path: string;
  pathBuffer: Uint8Array;
  flags: {
    isUnicode: boolean;
  };
}

export interface CrxHeader {
  version: number | null;
  pubKeyLength: number | null;
  signatureLength: number | null;
  publicKey?: Uint8Array;
  signature?: Uint8Array;
}

export interface LocalFileHeaderVars {
  versionsNeededToExtract: number | null;
  flags: number | null;
  compressionMethod: number | null;
  lastModifiedTime: number | null;
  lastModifiedDate: number | null;
  crc32: number | null;
  compressedSize: number | null;
  uncompressedSize: number | null;
  fileNameLength: number | null;
  extraFieldLength: number | null;
}

export interface DataDescriptorVars {
  dataDescriptorSignature: number | null;
  crc32: number | null;
  compressedSize: number | null;
  uncompressedSize: number | null;
}

const textDecoder = new TextDecoder();

export function decodeZipEntryPath(pathBuffer: Uint8Array): string {
  return textDecoder.decode(pathBuffer);
}

export function isZipUnicodeFlag(flags: number | null): boolean {
  return ((flags || 0) & 0x800) !== 0;
}

export function isZipDirectoryPath(path: string): boolean {
  if (path.length === 0) {
    return false;
  }
  const last = path.charCodeAt(path.length - 1);
  return last === 47 || last === 92;
}

export function getZipEntryType(path: string, uncompressedSize: number): "Directory" | "File" {
  return uncompressedSize === 0 && isZipDirectoryPath(path) ? "Directory" : "File";
}

export function buildZipEntryProps(
  path: string,
  pathBuffer: Uint8Array,
  flags: number | null
): ZipEntryPropsMeta {
  return {
    path,
    pathBuffer,
    flags: {
      isUnicode: isZipUnicodeFlag(flags)
    }
  };
}

export function resolveZipEntryLastModifiedDateTime(
  vars: ZipEntryVarsMeta,
  extraFields: ZipExtraFields
): Date {
  const dosDate = vars.lastModifiedDate || 0;
  const dosTime = vars.lastModifiedTime || 0;

  const dosDateTime = parseDosDateTimeUTC(dosDate, dosTime);

  const unixSecondsMtime = extraFields.mtimeUnixSeconds;
  if (unixSecondsMtime === undefined) {
    return dosDateTime;
  }

  return resolveZipLastModifiedDateFromUnixSeconds(dosDate, dosTime, unixSecondsMtime);
}

export function parseExtraField(extraField: Uint8Array, vars: ZipVars): ZipExtraFields {
  const extra: ZipExtraFields = {};

  // Parse known headers (ZIP64 and 0x5455 timestamp) if present.
  while (extraField && extraField.length >= 4) {
    const candidateExtra = parseBuffer(extraField, [
      ["signature", 2],
      ["partSize", 2]
    ]) as unknown as { signature: number | null; partSize: number | null };

    const signature = candidateExtra.signature;
    const partSize = candidateExtra.partSize;
    if (signature == null || partSize == null) {
      break;
    }

    const dataStart = 4;
    const dataEnd = dataStart + partSize;
    if (dataEnd > extraField.length) {
      break;
    }

    if (signature === 0x0001) {
      // ZIP64 extended information
      // Parse buffer based on data in ZIP64 central directory; order is important!
      const fieldsToExpect: [string, number][] = [];
      if (vars.uncompressedSize === 0xffffffff) {
        fieldsToExpect.push(["uncompressedSize", 8]);
      }
      if (vars.compressedSize === 0xffffffff) {
        fieldsToExpect.push(["compressedSize", 8]);
      }
      if (vars.offsetToLocalFileHeader === 0xffffffff) {
        fieldsToExpect.push(["offsetToLocalFileHeader", 8]);
      }

      const zip64 = parseBuffer(
        extraField.subarray(dataStart, dataEnd),
        fieldsToExpect
      ) as unknown as ZipExtraFields;
      if (zip64.uncompressedSize != null) {
        extra.uncompressedSize = zip64.uncompressedSize;
      }
      if (zip64.compressedSize != null) {
        extra.compressedSize = zip64.compressedSize;
      }
      if (zip64.offsetToLocalFileHeader != null) {
        extra.offsetToLocalFileHeader = zip64.offsetToLocalFileHeader;
      }
    } else if (signature === 0x5455) {
      const unixSeconds = parseExtendedTimestampMtimeUnixSeconds(extraField.subarray(0, dataEnd));
      if (unixSeconds !== undefined) {
        extra.mtimeUnixSeconds = unixSeconds;
      }
    }

    // Advance to next header: 4 bytes header + payload.
    extraField = extraField.subarray(dataEnd);
  }

  if (vars.compressedSize === 0xffffffff) {
    vars.compressedSize = extra.compressedSize!;
  }

  if (vars.uncompressedSize === 0xffffffff) {
    vars.uncompressedSize = extra.uncompressedSize!;
  }

  if (vars.offsetToLocalFileHeader === 0xffffffff) {
    vars.offsetToLocalFileHeader = extra.offsetToLocalFileHeader;
  }

  return extra;
}

export function hasDataDescriptorFlag(flags: number | null): boolean {
  return ((flags || 0) & 0x08) !== 0;
}

export function isFileSizeKnown(flags: number | null, compressedSize: number | null): boolean {
  return !hasDataDescriptorFlag(flags) || (compressedSize || 0) > 0;
}

export type DrainStream = Transform & { promise: () => Promise<void> };

export function autodrain(stream: { pipe: (dest: Transform) => unknown }): DrainStream {
  const draining = stream.pipe(
    new Transform({
      transform(_chunk: Uint8Array, _encoding: string, callback: () => void) {
        callback();
      }
    })
  ) as DrainStream;

  draining.promise = () =>
    new Promise<void>((resolve, reject) => {
      draining.on("finish", resolve);
      draining.on("error", reject);
    });

  return draining;
}

/**
 * Collects all data from a readable stream into a single Uint8Array.
 */
export function bufferStream(entry: Readable): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const chunks: Uint8Array[] = [];
    const stream = new Transform({
      transform(d: Uint8Array, _encoding: string, callback: () => void) {
        chunks.push(d);
        callback();
      }
    });

    stream.on("finish", () => {
      resolve(concatUint8Arrays(chunks));
    });
    stream.on("error", reject);

    entry.on("error", reject).pipe(stream);
  });
}

export type PullFn = (length: number) => Promise<Uint8Array>;

const STR_FUNCTION = "function";

export class PullStream extends Duplex {
  private readonly _queue = new ByteQueue();

  get buffer(): Uint8Array {
    return this._queue.view();
  }
  set buffer(value: Uint8Array) {
    this._queue.reset(value);
  }

  cb?: () => void;
  finished: boolean;
  match?: number;
  __emittedError?: Error;

  constructor() {
    super({ decodeStrings: false, objectMode: true });
    this.finished = false;

    this.on("finish", () => {
      this.finished = true;
      this.emit("chunk", false);
    });
  }

  _write(chunk: Uint8Array | string, _encoding: string, callback: () => void): void {
    const data = typeof chunk === "string" ? new TextEncoder().encode(chunk) : chunk;
    this._queue.append(data);
    this.cb = callback;
    this.emit("chunk");
  }

  _read(): void {}

  /**
   * The `eof` parameter is interpreted as `file_length` if the type is number
   * otherwise (i.e. Uint8Array) it is interpreted as a pattern signaling end of stream
   */
  stream(eof: number | Uint8Array, includeEof?: boolean): PassThrough {
    const p = new PassThrough();
    let done = false;

    const cb = (): void => {
      if (typeof this.cb === STR_FUNCTION) {
        const callback = this.cb;
        this.cb = undefined;
        callback();
      }
    };

    const pull = (): void => {
      let packet: Uint8Array | undefined;
      const available = this._queue.length;
      if (available) {
        if (typeof eof === "number") {
          const toRead = Math.min(eof, available);
          if (toRead > 0) {
            packet = this._queue.read(toRead);
            eof -= toRead;
          }
          done = done || eof === 0;
        } else {
          const view = this._queue.view();
          let match = indexOfUint8ArrayPattern(view, eof);
          if (match !== -1) {
            // store signature match byte offset to allow us to reference
            // this for zip64 offset
            this.match = match;
            if (includeEof) {
              match = match + eof.length;
            }
            if (match > 0) {
              packet = this._queue.read(match);
            }
            done = true;
          } else {
            const len = view.length - eof.length;
            if (len <= 0) {
              cb();
            } else {
              packet = this._queue.read(len);
            }
          }
        }
        if (packet) {
          p.write(packet, () => {
            if (
              this._queue.length === 0 ||
              (typeof eof !== "number" && eof.length && this._queue.length <= eof.length)
            ) {
              cb();
            }
          });
        }
      }

      if (!done) {
        if (this.finished) {
          this.removeListener("chunk", pull);
          this.emit("error", new Error("FILE_ENDED"));
          return;
        }
      } else {
        this.removeListener("chunk", pull);
        p.end();
      }
    };

    this.on("chunk", pull);
    pull();
    return p;
  }

  pull(eof: number | Uint8Array, includeEof?: boolean): Promise<Uint8Array> {
    if (eof === 0) {
      return Promise.resolve(new Uint8Array(0));
    }

    // If we already have the required data in buffer
    // we can resolve the request immediately
    if (typeof eof === "number" && this._queue.length > eof) {
      const data = this._queue.read(eof);
      return Promise.resolve(data);
    }

    // Otherwise we stream until we have it
    const chunks: Uint8Array[] = [];
    const concatStream = new Transform({
      transform(d: Uint8Array, _encoding: string, cb: () => void) {
        chunks.push(d);
        cb();
      }
    });

    let rejectHandler: (reason?: any) => void;
    let pullStreamRejectHandler: (e: Error) => void;

    return new Promise<Uint8Array>((resolve, reject) => {
      rejectHandler = reject;
      pullStreamRejectHandler = (e: Error) => {
        this.__emittedError = e;
        reject(e);
      };
      if (this.finished) {
        return reject(new Error("FILE_ENDED"));
      }
      this.once("error", pullStreamRejectHandler); // reject any errors from pullstream itself
      this.stream(eof, includeEof)
        .on("error", reject)
        .pipe(concatStream)
        .on("finish", () => {
          resolve(concatUint8Arrays(chunks));
        })
        .on("error", reject);
    }).finally(() => {
      this.removeListener("error", rejectHandler);
      this.removeListener("error", pullStreamRejectHandler);
    });
  }
}

export async function readCrxHeader(pull: PullFn): Promise<CrxHeader> {
  const data = await pull(12);
  const header = parseBuffer(data, CRX_HEADER_FORMAT) as unknown as CrxHeader;
  const pubKeyLength = header.pubKeyLength || 0;
  const signatureLength = header.signatureLength || 0;

  const keyAndSig = await pull(pubKeyLength + signatureLength);
  header.publicKey = keyAndSig.subarray(0, pubKeyLength);
  header.signature = keyAndSig.subarray(pubKeyLength);
  return header;
}

export async function readLocalFileHeader(pull: PullFn): Promise<{
  vars: LocalFileHeaderVars;
  fileNameBuffer: Uint8Array;
  extraFieldData: Uint8Array;
}> {
  const data = await pull(26);
  const vars = parseBuffer(data, LOCAL_FILE_HEADER_FORMAT) as unknown as LocalFileHeaderVars;
  const fileNameBuffer = await pull(vars.fileNameLength || 0);
  const extraFieldData = await pull(vars.extraFieldLength || 0);
  return { vars, fileNameBuffer, extraFieldData };
}

export async function readDataDescriptor(pull: PullFn): Promise<DataDescriptorVars> {
  const data = await pull(16);
  return parseBuffer(data, DATA_DESCRIPTOR_FORMAT) as unknown as DataDescriptorVars;
}

export async function consumeCentralDirectoryFileHeader(pull: PullFn): Promise<void> {
  const data = await pull(42);
  const vars = parseBuffer(data, CENTRAL_DIRECTORY_FILE_HEADER_FORMAT) as unknown as Record<
    string,
    number | null
  >;
  await pull(vars.fileNameLength || 0);
  await pull(vars.extraFieldLength || 0);
  await pull(vars.fileCommentLength || 0);
}

export async function consumeEndOfCentralDirectoryRecord(pull: PullFn): Promise<void> {
  const data = await pull(18);
  const vars = parseBuffer(data, END_OF_CENTRAL_DIRECTORY_FORMAT) as unknown as Record<
    string,
    number | null
  >;
  await pull(vars.commentLength || 0);
}
