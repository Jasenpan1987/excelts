/**
 * Unzipper parse-extra-field module
 * Original source: https://github.com/ZJONSSON/node-unzipper
 * License: MIT
 * Copyright (c) 2012 - 2013 Near Infinity Corporation
 * Commits in this fork are (c) Ziggy Jonsson (ziggy.jonsson.nyc@gmail.com)
 */

import { parse } from "./utils/parse-buffer";

export interface ZipVars {
  uncompressedSize: number;
  compressedSize: number;
  offsetToLocalFileHeader?: number;
}

export interface ExtraField {
  uncompressedSize?: number;
  compressedSize?: number;
  offsetToLocalFileHeader?: number;
  /** Info-ZIP extended timestamp (0x5455) mtime, Unix seconds (UTC). */
  mtimeUnixSeconds?: number;
}

/**
 * ZIP extra fields parsed from the "extra field" byte block.
 *
 * This is a friendlier name than `ExtraField`, but we keep `ExtraField` as the
 * exported back-compat type.
 */
export type ZipExtraFields = ExtraField;

export function parseExtraField(extraField: Uint8Array, vars: ZipVars): ExtraField {
  const extra: ExtraField = {};

  // Parse known headers (ZIP64 and 0x5455 timestamp) if present.
  while (extraField && extraField.length >= 4) {
    const candidateExtra = parse(extraField, [
      ["signature", 2],
      ["partSize", 2]
    ]);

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

      const zip64 = parse(extraField.subarray(dataStart, dataEnd), fieldsToExpect) as ExtraField;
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
      // Info-ZIP "Extended Timestamp" extra field
      // payload: flags(1) + [mtime(4)?] + [atime(4)?] + [ctime(4)?]
      const payload = extraField.subarray(dataStart, dataEnd);
      if (payload.length >= 5) {
        const flags = payload[0];
        if ((flags & 0x01) !== 0) {
          const view = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
          extra.mtimeUnixSeconds = view.getUint32(1, true) >>> 0;
        }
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
