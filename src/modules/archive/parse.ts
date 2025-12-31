import zlib from "zlib";
import { PassThrough, type Transform } from "../stream";
import { writeUint32LE } from "./utils/binary";
import {
  PullStream,
  runParseLoop,
  scanValidatedDataDescriptor,
  type EntryProps,
  type EntryVars,
  type ParseDriverState,
  type ParseEmitter,
  type ParseIO,
  type ParseOptions,
  type ZipEntry,
  type ValidatedDataDescriptorScanResult
} from "./parse.base";
import { DATA_DESCRIPTOR_SIG } from "./zip-constants";

/**
 * Creates an InflateRaw stream using Node.js native zlib.
 */
function createInflateRaw(): Transform {
  return zlib.createInflateRaw() as unknown as Transform;
}

export type { CrxHeader } from "./parse.base";

export type { EntryProps, EntryVars, ParseOptions, ZipEntry };

const dataDescriptorSignature = writeUint32LE(DATA_DESCRIPTOR_SIG);

export type ParseStream = PullStream & {
  promise(): Promise<void>;
};

export function createParseClass(createInflateRawFn: () => Transform | PassThrough): {
  new (opts?: ParseOptions): ParseStream;
} {
  return class Parse extends PullStream {
    private _opts: ParseOptions;
    private _driverState: ParseDriverState = {};

    constructor(opts: ParseOptions = {}) {
      super();
      this._opts = opts;

      const io: ParseIO = {
        pull: async (length: number) => this.pull(length),
        pullUntil: async (pattern: Uint8Array, includeEof?: boolean) =>
          this.pull(pattern, includeEof),
        stream: (length: number) => this.stream(length),
        streamUntilDataDescriptor: () => this._streamUntilValidatedDataDescriptor(),
        setDone: () => {
          this.end();
          this.push(null);
        }
      };

      const emitter: ParseEmitter = {
        emitEntry: (entry: ZipEntry) => {
          this.emit("entry", entry);
        },
        pushEntry: (entry: ZipEntry) => {
          this.push(entry);
        },
        pushEntryIfPiped: (entry: ZipEntry) => {
          const state = (this as any)._readableState;
          if (state.pipesCount || (state.pipes && state.pipes.length)) {
            this.push(entry);
          }
        },
        emitCrxHeader: header => {
          (this as any).crxHeader = header;
          this.emit("crx-header", header);
        },
        emitError: err => {
          this.emit("error", err);
        },
        emitClose: () => {
          this.emit("close");
        }
      };

      // Parse records as data arrives. Only emit `close` when parsing is complete.
      runParseLoop(this._opts, io, emitter, createInflateRawFn, this._driverState).catch(
        (e: Error) => {
          if (!this.__emittedError || this.__emittedError !== e) {
            this.emit("error", e);
          }
          this.emit("close");
        }
      );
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
