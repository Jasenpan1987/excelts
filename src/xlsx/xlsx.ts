/**
 * XLSX - Node.js version with full functionality
 *
 * Extends XLSX with:
 * - readFile: Read from file path
 * - writeFile: Write to file path
 * - Constructor injects readFileAsync for filename-based media loading
 *
 * Inherited from XLSX:
 * - read: Read from stream
 * - write: Write to stream
 * - load: Load from buffer
 * - writeBuffer: Write to buffer (Uint8Array)
 * - addMedia: Supports buffer, base64, and filename (via readFileAsync)
 */

import fs from "fs";
import { fileExists } from "../utils/utils";
import { XLSX as XLSXBase } from "./xlsx.browser";

class XLSX extends XLSXBase {
  constructor(workbook: any) {
    super(workbook);
    // Provide file reading capability for addMedia
    this.readFileAsync = (filename: string) => fs.promises.readFile(filename);
  }
  // ===========================================================================
  // Node.js specific: File operations
  // ===========================================================================

  async readFile(filename: string, options?: any): Promise<any> {
    if (!(await fileExists(filename))) {
      throw new Error(`File not found: ${filename}`);
    }
    const stream = fs.createReadStream(filename);
    try {
      return await this.read(stream, options);
    } finally {
      stream.close();
    }
  }

  writeFile(filename: string, options?: any): Promise<void> {
    const stream = fs.createWriteStream(filename);

    return new Promise((resolve, reject) => {
      let settled = false;

      const cleanup = () => {
        stream.off("finish", onFinish);
        stream.off("error", onError);
        stream.off("close", onClose);
      };

      const onFinish = () => {
        if (!settled) {
          settled = true;
          resolve();
        }
      };

      const onError = (error: Error) => {
        if (!settled) {
          settled = true;
          reject(error);
        }
      };

      const onClose = () => {
        cleanup();
      };

      stream.once("finish", onFinish);
      stream.once("error", onError);
      stream.once("close", onClose);

      this.write(stream, options).catch(err => {
        if (!settled) {
          settled = true;
          reject(err);
        }
        // Ensure the underlying FD is closed on failure. Keep listeners
        // attached until the stream closes, otherwise the emitted 'error'
        // event can become an uncaught exception.
        stream.destroy(err);
      });
    });
  }
}

export { XLSX };
