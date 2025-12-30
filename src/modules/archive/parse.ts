import zlib from "zlib";
import type { Transform } from "../stream";
import { PassThrough, pipeline } from "../stream";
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
  type ZipExtraFields,
  readCrxHeader,
  readDataDescriptor,
  readLocalFileHeader,
  resolveZipEntryLastModifiedDateTime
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

const endDirectorySignature = writeUint32LE(END_OF_CENTRAL_DIR_SIG);
const dataDescriptorSignature = writeUint32LE(DATA_DESCRIPTOR_SIG);

export interface ParseOptions {
  verbose?: boolean;
  forceStream?: boolean;
}

export type { CrxHeader } from "./parse.base";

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
  extraFields: ZipExtraFields;
  size?: number;
  __autodraining?: boolean;
  autodrain: () => DrainStream;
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
    entry.type = getZipEntryType(fileName, vars.uncompressedSize);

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
    let eof: number | Uint8Array;

    entry.__autodraining = __autodraining; // expose __autodraining for test purposes
    const inflater =
      vars.compressionMethod && !__autodraining ? createInflateRaw() : new PassThrough();

    if (fileSizeKnown) {
      entry.size = vars.uncompressedSize;
      eof = vars.compressedSize;
    } else {
      eof = dataDescriptorSignature;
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
      this.on("finish", resolve);
      this.on("error", reject);
    });
  }
}

export function createParse(opts?: ParseOptions): Parse {
  return new Parse(opts);
}
