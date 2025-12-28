/**
 * WorkbookReader - Cross-Platform Streaming Workbook Reader
 *
 * Works in both Node.js and Browser. Buffers waiting worksheets in memory.
 */

import { iterateStream } from "../utils/iterate-stream";
import { WorksheetReader } from "./worksheet-reader.base";
import { HyperlinkReader } from "./hyperlink-reader.base";
import {
  WorkbookReaderBase,
  type CommonInput,
  type WorkbookReaderOptions,
  type WorksheetReadyEvent,
  WorkbookReaderOptionsSchema
} from "./workbook-reader.abstract";

// Re-export types
export type {
  WorkbookReaderOptions,
  InternalWorksheetOptions,
  SharedStringRichText,
  SharedStringValue,
  WorkbookRelationship,
  SheetMetadata,
  WorkbookModel,
  WorkbookPropertiesXform,
  ParseEventType,
  SharedStringEvent,
  WorksheetReadyEvent,
  HyperlinksEvent,
  ParseEvent,
  CommonInput
} from "./workbook-reader.abstract";

interface WaitingWorksheet {
  sheetNo: string;
  data: Uint8Array[];
}

class WorkbookReader extends WorkbookReaderBase<
  CommonInput,
  WorksheetReader,
  HyperlinkReader,
  WaitingWorksheet
> {
  constructor(input: CommonInput, options: WorkbookReaderOptions = {}) {
    super(input, options, WorksheetReader, HyperlinkReader);
  }

  async _storeWaitingWorksheet(sheetNo: string, entry: any): Promise<WaitingWorksheet> {
    const chunks: Uint8Array[] = [];
    for await (const chunk of iterateStream(entry)) {
      if (chunk instanceof Uint8Array) {
        chunks.push(chunk);
      } else if (typeof chunk === "string") {
        chunks.push(new TextEncoder().encode(chunk));
      }
    }
    return { sheetNo, data: chunks };
  }

  async *_processWaitingWorksheets(
    waitingWorksheets: WaitingWorksheet[]
  ): AsyncIterableIterator<WorksheetReadyEvent<WorksheetReader>> {
    for (const ws of waitingWorksheets) {
      const iterator = (async function* () {
        for (const chunk of ws.data) {
          yield chunk;
        }
      })();
      yield* this._parseWorksheet(iterator, ws.sheetNo);
    }
  }
}

export { WorkbookReader, WorkbookReaderOptionsSchema };
