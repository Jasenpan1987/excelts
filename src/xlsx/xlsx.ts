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
      const workbook = await this.read(stream, options);
      stream.close();
      return workbook;
    } catch (error) {
      stream.close();
      throw error;
    }
  }

  writeFile(filename: string, options?: any): Promise<void> {
    const stream = fs.createWriteStream(filename);

    return new Promise((resolve, reject) => {
      const cleanup = () => {
        stream.removeListener("finish", onFinish);
        stream.removeListener("error", onError);
      };

      const onFinish = () => {
        cleanup();
        resolve();
      };

      const onError = (error: Error) => {
        cleanup();
        reject(error);
      };

      stream.once("finish", onFinish);
      stream.on("error", onError);

      this.write(stream, options)
        .then(() => {
          stream.end();
        })
        .catch(err => {
          cleanup();
          reject(err);
        });
    });
  }
}

export { XLSX };
