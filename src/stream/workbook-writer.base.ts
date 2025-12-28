/**
 * WorkbookWriter - Cross-Platform Streaming Excel Writer
 *
 * Works in both Node.js and Browser. For filename support, use Node.js version.
 */

import { WorksheetWriter } from "./worksheet-writer";
import {
  WorkbookWriterBase,
  type WorkbookWriterOptions,
  type ZipOptions,
  type ZlibOptions
} from "./workbook-writer.abstract";

export type { WorkbookWriterOptions, ZipOptions, ZlibOptions };

class WorkbookWriter extends WorkbookWriterBase<WorksheetWriter> {
  constructor(options: WorkbookWriterOptions = {}) {
    super(options, WorksheetWriter);
  }
}

export { WorkbookWriter };
