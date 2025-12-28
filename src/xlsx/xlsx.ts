/**
 * XLSX - Node.js version with full functionality
 *
 * Extends XLSX with:
 * - readFile: Read from file path
 * - writeFile: Write to file path
 * - addMedia: Override to support loading images from file paths
 *
 * Inherited from XLSX:
 * - read: Read from stream
 * - write: Write to stream
 * - load: Load from buffer
 * - writeBuffer: Write to buffer
 */

import fs from "fs";
import { fileExists } from "../utils/utils";
import { XLSX as XLSXBase, type IZipWriter } from "./xlsx.browser";

function fsReadFileAsync(filename: string, options?: any): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    fs.readFile(filename, options, (error, data) => {
      if (error) {
        reject(error);
      } else {
        resolve(data);
      }
    });
  });
}

class XLSX extends XLSXBase {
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

  // ===========================================================================
  // Node.js specific: Return Buffer instead of Uint8Array
  // ===========================================================================

  async writeBuffer(options?: any): Promise<Buffer> {
    const data = await super.writeBuffer(options);
    return Buffer.from(data);
  }

  // ===========================================================================
  // Node.js specific: Media handling with file support
  // ===========================================================================

  async addMedia(zip: IZipWriter, model: any): Promise<void> {
    await Promise.all(
      model.media.map(async (medium: any) => {
        if (medium.type === "image") {
          const filename = `xl/media/${medium.name}.${medium.extension}`;
          // Node.js specific: support loading from file path
          if (medium.filename) {
            const data = await fsReadFileAsync(medium.filename);
            return zip.append(data, { name: filename });
          }
          if (medium.buffer) {
            return zip.append(medium.buffer, { name: filename });
          }
          if (medium.base64) {
            const dataimg64 = medium.base64;
            const content = dataimg64.substring(dataimg64.indexOf(",") + 1);
            return zip.append(content, { name: filename, base64: true });
          }
        }
        throw new Error("Unsupported media");
      })
    );
  }
}

export { XLSX };
