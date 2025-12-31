import zlib from "zlib";
import { PassThrough, pipeline, type Transform } from "../stream";
import { readUint32LE, writeUint32LE } from "./utils/binary";
import {
  autodrain,
  bufferStream,
  buildZipEntryProps,
  consumeCentralDirectoryFileHeader,
  consumeEndOfCentralDirectoryRecord,
  decodeZipEntryPath,
  type CrxHeader,
  type DrainStream,
  getZipEntryType,
  isFileSizeKnown,
  parseExtraField,
  PullStream,
  readCrxHeader,
  readDataDescriptor,
  readLocalFileHeader,
  resolveZipEntryLastModifiedDateTime,
  scanValidatedDataDescriptor,
  type ValidatedDataDescriptorScanResult,
  type ZipExtraFields
} from "./parse.base";
import {
  CENTRAL_DIR_HEADER_SIG,
  DATA_DESCRIPTOR_SIG,
  END_OF_CENTRAL_DIR_SIG,
  LOCAL_FILE_HEADER_SIG
} from "./zip-constants";

/**
 * Creates an InflateRaw stream using Node.js native zlib.
 */
function createInflateRaw(): Transform {
  return zlib.createInflateRaw() as unknown as Transform;
}

export type { CrxHeader } from "./parse.base";

export interface ParseOptions {
  verbose?: boolean;
  forceStream?: boolean;
}

export interface EntryVars {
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
  extraFields: ZipExtraFields;
  size?: number;
  __autodraining?: boolean;
  autodrain: () => DrainStream;
  buffer: () => Promise<Uint8Array>;
}

const endDirectorySignature = writeUint32LE(END_OF_CENTRAL_DIR_SIG);
const dataDescriptorSignature = writeUint32LE(DATA_DESCRIPTOR_SIG);

export type ParseStream = PullStream & {
  promise(): Promise<void>;
};

export function createParseClass(createInflateRawFn: () => Transform | PassThrough): {
  new (opts?: ParseOptions): ParseStream;
} {
  return class Parse extends PullStream {
    private _opts: ParseOptions;
    crxHeader?: CrxHeader;
    reachedCD?: boolean;

    constructor(opts: ParseOptions = {}) {
      super();
      this._opts = opts;

      // Parse records as data arrives. Only emit `close` when parsing is complete.
      // Emitting `close` on writable `finish` can prematurely stop consumers that
      // are waiting for entries while inflate pipelines are still running.
      this._readRecord()
        .then(() => {
          this.emit("close");
        })
        .catch((e: Error) => {
          if (!this.__emittedError || this.__emittedError !== e) {
            this.emit("error", e);
          }
          this.emit("close");
        });
    }

    private async _readRecord(): Promise<void> {
      const data = await this.pull(4);
      if (data.length === 0) {
        return;
      }

      const signature = readUint32LE(data, 0);

      if (signature === 0x34327243) {
        const shouldLoop = await this._readCrxHeader();
        if (shouldLoop) {
          return this._readRecord();
        }
        return;
      }
      if (signature === LOCAL_FILE_HEADER_SIG) {
        const shouldLoop = await this._readFile();
        if (shouldLoop) {
          return this._readRecord();
        }
        return;
      } else if (signature === CENTRAL_DIR_HEADER_SIG) {
        this.reachedCD = true;
        const shouldLoop = await this._readCentralDirectoryFileHeader();
        if (shouldLoop) {
          return this._readRecord();
        }
        return;
      } else if (signature === END_OF_CENTRAL_DIR_SIG) {
        await this._readEndOfCentralDirectoryRecord();
        return;
      } else if (this.reachedCD) {
        // _readEndOfCentralDirectoryRecord expects the EOCD signature to be consumed
        // so set includeEof=true
        const includeEof = true;
        await this.pull(endDirectorySignature, includeEof);
        await this._readEndOfCentralDirectoryRecord();
        return;
      } else {
        this.emit("error", new Error("invalid signature: 0x" + signature.toString(16)));
      }
    }

    private async _readCrxHeader(): Promise<boolean> {
      this.crxHeader = await readCrxHeader(async length => this.pull(length));
      this.emit("crx-header", this.crxHeader);
      return true;
    }

    private async _readFile(): Promise<boolean> {
      const {
        vars: headerVars,
        fileNameBuffer,
        extraFieldData
      } = await readLocalFileHeader(async length => this.pull(length));
      const vars = headerVars as unknown as EntryVars;

      if (this.crxHeader) {
        vars.crxHeader = this.crxHeader;
      }

      const fileName = decodeZipEntryPath(fileNameBuffer);

      const entry = new PassThrough() as ZipEntry;
      let __autodraining = false;

      entry.autodrain = function () {
        __autodraining = true;
        return autodrain(entry);
      };

      entry.buffer = function () {
        return bufferStream(entry);
      };

      entry.path = fileName;
      entry.props = buildZipEntryProps(fileName, fileNameBuffer, vars.flags) as EntryProps;
      entry.type = getZipEntryType(fileName, vars.uncompressedSize || 0);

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

      const extra = parseExtraField(extraFieldData, vars);
      vars.lastModifiedDateTime = resolveZipEntryLastModifiedDateTime(vars, extra);

      entry.vars = vars;
      entry.extraFields = extra;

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
          extraFields: entry.extraFields
        });
      }

      const fileSizeKnown = isFileSizeKnown(vars.flags, vars.compressedSize);

      entry.__autodraining = __autodraining; // expose __autodraining for test purposes
      const inflater =
        vars.compressionMethod && !__autodraining ? createInflateRawFn() : new PassThrough();

      return new Promise<boolean>((resolve, reject) => {
        const source = fileSizeKnown
          ? this.stream(vars.compressedSize || 0)
          : this._streamUntilValidatedDataDescriptor();

        pipeline(source as any, inflater as any, entry as any)
          .then(() => {
            return fileSizeKnown
              ? resolve(true)
              : this._processDataDescriptor(entry).then(resolve).catch(reject);
          })
          .catch(reject);
      });
    }

    /**
     * Stream file data until we reach a DATA_DESCRIPTOR record boundary.
     */
    private _streamUntilValidatedDataDescriptor(): PassThrough {
      const output = new PassThrough();
      let done = false;

      // Total number of compressed bytes already emitted for this entry.
      let bytesEmitted = 0;
      let searchFrom = 0;

      const scanResult: ValidatedDataDescriptorScanResult = { foundIndex: -1, nextSearchFrom: 0 };

      // Keep enough bytes to validate: descriptor(16) + next record sig(4) = 20.
      // Signature split across chunks is handled by the scan cursor overlap.
      const keepTailBytes = 20;

      const cleanup = (): void => {
        this.removeListener("chunk", onChunk);
      };

      const onChunk = (): void => {
        if (done) {
          return;
        }

        while (this._queue.length > 0) {
          const view = this._queue.view();
          scanValidatedDataDescriptor(
            view,
            dataDescriptorSignature,
            bytesEmitted,
            searchFrom,
            scanResult
          );
          const foundIndex = scanResult.foundIndex;
          searchFrom = scanResult.nextSearchFrom;

          if (foundIndex !== -1) {
            if (foundIndex > 0) {
              output.write(this._queue.read(foundIndex));
              bytesEmitted += foundIndex;
              searchFrom = Math.max(0, searchFrom - foundIndex);
            }
            done = true;
            this._maybeReleaseWriteCallback();
            cleanup();
            output.end();
            return;
          }

          // Flush most of the buffered data but keep a tail so a potential signature
          // split across chunks can still be detected/validated.
          const flushLen = Math.max(0, view.length - keepTailBytes);
          if (flushLen > 0) {
            output.write(this._queue.read(flushLen));
            bytesEmitted += flushLen;
            searchFrom = Math.max(0, searchFrom - flushLen);
            if (this._queue.length <= keepTailBytes) {
              this._maybeReleaseWriteCallback();
            }
            return;
          }

          // Need more data.
          break;
        }

        if (!done && this.finished) {
          done = true;
          cleanup();
          output.destroy(new Error("FILE_ENDED: Data descriptor not found"));
        }
      };

      this.on("chunk", onChunk);
      queueMicrotask(onChunk);
      return output;
    }

    private async _processDataDescriptor(entry: ZipEntry): Promise<boolean> {
      const vars = await readDataDescriptor(async length => this.pull(length));
      entry.size = vars.uncompressedSize || 0;
      return true;
    }

    private async _readCentralDirectoryFileHeader(): Promise<boolean> {
      await consumeCentralDirectoryFileHeader(async length => this.pull(length));
      return true;
    }

    private async _readEndOfCentralDirectoryRecord(): Promise<void> {
      await consumeEndOfCentralDirectoryRecord(async length => this.pull(length));
      this.end();
      this.push(null);
    }

    promise(): Promise<void> {
      return new Promise<void>((resolve, reject) => {
        const done = (): void => resolve();
        this.on("end", done);
        this.on("close", done);
        this.on("error", reject);
      });
    }
  };
}

const BaseParse = createParseClass(createInflateRaw);

export class Parse extends BaseParse {}

export function createParse(opts?: ParseOptions): Parse {
  return new Parse(opts);
}
