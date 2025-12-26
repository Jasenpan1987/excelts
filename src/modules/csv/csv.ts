/**
 * CSV class - Node.js Version
 *
 * Extends browser CSV class with file system support.
 */

import fs from "fs";
import { fileExists } from "../../utils/utils";
import {
  CSV as CSVBrowser,
  type CsvStreamReadOptions,
  type CsvStreamWriteOptions
} from "./csv.browser";
import type { Readable, Writable } from "../stream/streams";
import type { Worksheet } from "../../doc/worksheet";

class CSV extends CSVBrowser {
  override async readFile(filename: string, options?: CsvStreamReadOptions): Promise<Worksheet> {
    if (!(await fileExists(filename))) {
      throw new Error(`File not found: ${filename}`);
    }

    const readStream = fs.createReadStream(filename, {
      encoding: "utf8",
      highWaterMark: options?.highWaterMark ?? 64 * 1024
    });

    return this.read(readStream as unknown as Readable, options);
  }

  override async writeFile(filename: string, options?: CsvStreamWriteOptions): Promise<void> {
    const writeStream = fs.createWriteStream(filename, {
      encoding: (options?.encoding || "utf8") as BufferEncoding,
      highWaterMark: options?.highWaterMark ?? 64 * 1024
    });

    return this.write(writeStream as unknown as Writable, options);
  }
}

export { CSV };
export type {
  CsvReadOptions,
  CsvWriteOptions,
  CsvStreamReadOptions,
  CsvStreamWriteOptions
} from "./csv.browser";
export { CsvParserStream, CsvFormatterStream } from "./csv-stream";
