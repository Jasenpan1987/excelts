/**
 * Node.js utility functions
 * Re-exports shared utilities and adds Node.js-specific implementations
 */

import fs from "fs";

// Re-export all shared utilities
export {
  delay,
  nop,
  inherits,
  dateToExcel,
  excelToDate,
  toIsoDateString,
  parsePath,
  getRelsPath,
  xmlDecode,
  xmlEncode,
  validInt,
  isDateFmt,
  parseBoolean,
  range,
  toSortedArray,
  objectFromProps,
  bufferToString,
  base64ToUint8Array,
  uint8ArrayToBase64,
  stringToUtf16Le
} from "./utils.base";

// =============================================================================
// File system utilities (Node.js only)
// =============================================================================

export function fileExists(path: string): Promise<boolean> {
  return new Promise(resolve => {
    fs.access(path, fs.constants.F_OK, err => {
      resolve(!err);
    });
  });
}
