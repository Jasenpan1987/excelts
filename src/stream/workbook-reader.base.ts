/**
 * WorkbookReader - Cross-Platform Streaming Workbook Reader
 *
 * This is the base implementation that works in both Node.js and Browser.
 * Uses the cross-platform EventEmitter from modules/stream.
 *
 * Browser Usage:
 * ```ts
 * // From Uint8Array (e.g., from fetch or File API)
 * const buffer = await file.arrayBuffer();
 * const reader = new WorkbookReader(new Uint8Array(buffer));
 * for await (const worksheet of reader) {
 *   for await (const row of worksheet) {
 *     console.log(row.values);
 *   }
 * }
 * ```
 */

import { EventEmitter, Readable } from "../modules/stream/streams";
import { iterateStream } from "../utils/iterate-stream";
import { parseSax } from "../utils/parse-sax";
import { StylesXform } from "../xlsx/xform/style/styles-xform";
import { WorkbookXform } from "../xlsx/xform/book/workbook-xform";
import { RelationshipsXform } from "../xlsx/xform/core/relationships-xform";
import { WorksheetReader } from "./worksheet-reader.base";
import { HyperlinkReader } from "./hyperlink-reader.base";
import { createParse } from "../modules/unzip/parse";
import type { WorksheetState, Font, WorkbookProperties } from "../types";

// ============================================================================
// Internal Types
// ============================================================================

/** Internal options type that includes undocumented 'prep' value */
export interface InternalWorksheetOptions {
  worksheets?: "emit" | "ignore" | "prep";
  sharedStrings?: "cache" | "emit" | "ignore";
  hyperlinks?: "cache" | "emit" | "ignore";
  styles?: "cache" | "ignore";
  entries?: "emit" | "ignore";
}

/** Rich text item from shared strings */
export interface SharedStringRichText {
  richText: Array<{
    font: Partial<Font> | null;
    text: string | null;
  }>;
}

/** Shared string value - either plain text or rich text */
export type SharedStringValue = string | SharedStringRichText;

/** Relationship entry from workbook.xml.rels */
export interface WorkbookRelationship {
  Id: string;
  Target: string;
  Type?: string;
}

/** Sheet metadata from workbook.xml */
export interface SheetMetadata {
  id: number;
  name: string;
  state?: WorksheetState;
  rId: string;
}

/** Workbook model parsed from workbook.xml */
export interface WorkbookModel {
  sheets?: SheetMetadata[];
  properties?: Partial<WorkbookProperties>;
  views?: unknown[];
  definedNames?: unknown[];
}

/** Properties parsed from workbook.xml (workbookPr element) */
export interface WorkbookPropertiesXform {
  model?: Partial<WorkbookProperties>;
}

/** Waiting worksheet for deferred parsing (browser: buffered in memory) */
interface WaitingWorksheet {
  sheetNo: string;
  data: Uint8Array[];
}

/** Entry event payload */
interface EntryPayload {
  type: "shared-strings" | "styles" | "workbook" | "worksheet" | "hyperlinks";
  id?: string;
}

/** Parse event types */
export type ParseEventType = "shared-strings" | "worksheet" | "hyperlinks";

export interface SharedStringEvent {
  eventType: "shared-strings";
  value: { index: number; text: SharedStringValue };
}

export interface WorksheetReadyEvent {
  eventType: "worksheet";
  value: WorksheetReader;
}

export interface HyperlinksEvent {
  eventType: "hyperlinks";
  value: HyperlinkReader;
}

export type ParseEvent = SharedStringEvent | WorksheetReadyEvent | HyperlinksEvent;

// ============================================================================
// Public Types
// ============================================================================

/**
 * Options for WorkbookReader
 */
export interface WorkbookReaderOptions {
  /**
   * Specifies whether to emit worksheets ('emit') or not ('ignore').
   * @default 'emit'
   */
  worksheets?: "emit" | "ignore";
  /**
   * Specifies whether to cache shared strings ('cache'), emit them ('emit'), or ignore them ('ignore').
   * @default 'cache'
   */
  sharedStrings?: "cache" | "emit" | "ignore";
  /**
   * Specifies whether to cache hyperlinks ('cache'), emit them ('emit'), or ignore them ('ignore').
   * @default 'ignore'
   */
  hyperlinks?: "cache" | "emit" | "ignore";
  /**
   * Specifies whether to cache styles ('cache') or ignore them ('ignore').
   * @default 'ignore'
   */
  styles?: "cache" | "ignore";
  /**
   * Specifies whether to emit entries ('emit') or not ('ignore').
   * @default 'ignore'
   */
  entries?: "emit" | "ignore";
}

// Input can be Uint8Array, ArrayBuffer, or a Readable stream
export type WorkbookInput = Uint8Array | ArrayBuffer | Readable;

class WorkbookReader extends EventEmitter {
  input: WorkbookInput;
  options: {
    worksheets: "emit" | "ignore";
    sharedStrings: "cache" | "emit" | "ignore";
    hyperlinks: "cache" | "emit" | "ignore";
    styles: "cache" | "ignore";
    entries: "emit" | "ignore";
  };
  styles: StylesXform;
  stream?: Readable;
  sharedStrings?: SharedStringValue[];
  workbookRels?: WorkbookRelationship[];
  properties?: WorkbookPropertiesXform;
  model?: WorkbookModel;

  constructor(input: WorkbookInput, options: WorkbookReaderOptions = {}) {
    super();

    this.input = input;

    this.options = {
      worksheets: "emit",
      sharedStrings: "cache",
      hyperlinks: "ignore",
      styles: "ignore",
      entries: "ignore",
      ...options
    };

    this.styles = new StylesXform();
    this.styles.init();
  }

  _getStream(input: WorkbookInput): Readable {
    if (input instanceof Readable) {
      return input;
    }
    // Convert ArrayBuffer to Uint8Array
    if (input instanceof ArrayBuffer) {
      input = new Uint8Array(input);
    }
    // Create a Readable from Uint8Array
    if (input instanceof Uint8Array) {
      const readable = new Readable();
      readable.push(input);
      readable.push(null);
      return readable;
    }
    throw new Error(`Could not recognise input: ${input}`);
  }

  async read(input?: WorkbookInput, options?: WorkbookReaderOptions): Promise<void> {
    try {
      for await (const { eventType, value } of this.parse(input, options)) {
        switch (eventType) {
          case "shared-strings":
            this.emit(eventType, value);
            break;
          case "worksheet":
            this.emit(eventType, value);
            await value.read();
            break;
          case "hyperlinks":
            this.emit(eventType, value);
            break;
        }
      }
      this.emit("end");
      this.emit("finished");
    } catch (error) {
      this.emit("error", error);
    }
  }

  async *[Symbol.asyncIterator](): AsyncIterableIterator<WorksheetReader> {
    for await (const { eventType, value } of this.parse()) {
      if (eventType === "worksheet") {
        yield value;
      }
    }
  }

  async *parse(
    input?: WorkbookInput,
    options?: WorkbookReaderOptions
  ): AsyncIterableIterator<ParseEvent> {
    if (options) {
      // Note: This replaces all options, not merging with constructor defaults.
      // This is intentional for backwards compatibility - passing partial options
      // to parse() will leave unspecified options as undefined.
      this.options = options as typeof this.options;
    }
    const stream = (this.stream = this._getStream(input || this.input));
    const zip = createParse({ forceStream: true });

    // Handle pipe errors to prevent unhandled rejection
    stream.on("error", (err: Error) => {
      zip.emit("error", err);
    });
    stream.pipe(zip);

    // worksheets, deferred for parsing after shared strings reading
    // In browser mode, we buffer the data in memory instead of temp files
    const waitingWorkSheets: WaitingWorksheet[] = [];

    for await (const entry of iterateStream(zip)) {
      let match;
      let sheetNo;
      // Normalize path: remove leading slash if present
      const normalizedPath = entry.path.startsWith("/") ? entry.path.slice(1) : entry.path;
      switch (normalizedPath) {
        case "_rels/.rels":
          break;
        case "xl/_rels/workbook.xml.rels":
          await this._parseRels(entry);
          break;
        case "xl/workbook.xml":
          await this._parseWorkbook(entry);
          break;
        case "xl/sharedStrings.xml":
          for await (const item of this._parseSharedStrings(entry)) {
            yield { eventType: "shared-strings", value: item };
          }
          break;
        case "xl/styles.xml":
          await this._parseStyles(entry);
          break;
        default:
          if (normalizedPath.match(/xl\/worksheets\/sheet\d+[.]xml/)) {
            match = normalizedPath.match(/xl\/worksheets\/sheet(\d+)[.]xml/);
            sheetNo = match![1];
            if (this.sharedStrings && this.workbookRels) {
              yield* this._parseWorksheet(iterateStream(entry), sheetNo);
              // Skip autodrain - entry already consumed by _parseWorksheet
              continue;
            } else {
              // Worksheet arrives before sharedStrings - buffer in memory
              const chunks: Uint8Array[] = [];
              for await (const chunk of iterateStream(entry)) {
                if (chunk instanceof Uint8Array) {
                  chunks.push(chunk);
                } else if (typeof chunk === "string") {
                  const encoded = new TextEncoder().encode(chunk);
                  chunks.push(encoded);
                }
              }
              waitingWorkSheets.push({ sheetNo, data: chunks });
              continue; // Skip autodrain for buffered entries
            }
          } else if (normalizedPath.match(/xl\/worksheets\/_rels\/sheet\d+[.]xml.rels/)) {
            match = normalizedPath.match(/xl\/worksheets\/_rels\/sheet(\d+)[.]xml.rels/);
            sheetNo = match![1];
            yield* this._parseHyperlinks(iterateStream(entry), sheetNo);
            // Skip autodrain - entry already consumed by _parseHyperlinks
            continue;
          }
          break;
      }
      entry.autodrain();
    }

    // Process waiting worksheets from memory buffer
    for (const worksheet of waitingWorkSheets) {
      // Create async iterator from buffered data
      const iterator = (async function* () {
        for (const chunk of worksheet.data) {
          yield chunk;
        }
      })();
      yield* this._parseWorksheet(iterator, worksheet.sheetNo);
    }
  }

  _emitEntry(payload: EntryPayload): void {
    if (this.options.entries === "emit") {
      this.emit("entry", payload);
    }
  }

  async _parseRels(entry: Parameters<typeof iterateStream>[0]): Promise<void> {
    const xform = new RelationshipsXform();
    this.workbookRels = await xform.parseStream(iterateStream(entry));
  }

  async _parseWorkbook(entry: Parameters<typeof iterateStream>[0]): Promise<void> {
    this._emitEntry({ type: "workbook" });

    const workbook = new WorkbookXform();
    this.model = await workbook.parseStream(iterateStream(entry));

    this.properties = workbook.map.workbookPr as WorkbookPropertiesXform;
  }

  async *_parseSharedStrings(
    entry: Parameters<typeof iterateStream>[0]
  ): AsyncIterableIterator<{ index: number; text: SharedStringValue }> {
    this._emitEntry({ type: "shared-strings" });
    switch (this.options.sharedStrings) {
      case "cache":
        this.sharedStrings = [];
        break;
      case "emit":
        break;
      default:
        return;
    }

    let text: string | null = null;
    let richText: Array<{ font: Partial<Font> | null; text: string | null }> = [];
    let index = 0;
    let font: Partial<Font> | null = null;
    let inRichText = false;
    for await (const events of parseSax(iterateStream(entry))) {
      for (const { eventType, value } of events) {
        if (eventType === "opentag") {
          const node = value;
          switch (node.name) {
            case "b":
              font = font || {};
              font.bold = true;
              break;
            case "charset":
              font = font || {};
              font.charset = parseInt(node.attributes.charset, 10);
              break;
            case "color":
              font = font || {};
              font.color = {};
              if (node.attributes.rgb) {
                font.color.argb = node.attributes.rgb;
              }
              if (node.attributes.val) {
                font.color.argb = node.attributes.val;
              }
              if (node.attributes.theme) {
                font.color.theme = node.attributes.theme;
              }
              break;
            case "family":
              font = font || {};
              font.family = parseInt(node.attributes.val, 10);
              break;
            case "i":
              font = font || {};
              font.italic = true;
              break;
            case "outline":
              font = font || {};
              font.outline = true;
              break;
            case "rFont":
              font = font || {};
              font.name = node.attributes.val;
              break;
            case "r":
              inRichText = true;
              break;
            case "si":
              font = null;
              richText = [];
              text = null;
              inRichText = false;
              break;
            case "sz":
              font = font || {};
              font.size = parseInt(node.attributes.val, 10);
              break;
            case "strike":
              font = font || {};
              font.strike = true;
              break;
            case "t":
              text = null;
              break;
            case "u":
              font = font || {};
              font.underline = true;
              break;
            case "vertAlign":
              font = font || {};
              font.vertAlign = node.attributes.val;
              break;
          }
        } else if (eventType === "text") {
          text = text ? text + value : value;
        } else if (eventType === "closetag") {
          const node = value;
          switch (node.name) {
            case "r":
              if (inRichText) {
                richText.push({
                  font,
                  text
                });
                font = null;
                text = null;
              }
              break;
            case "si":
              if (this.options.sharedStrings === "cache") {
                this.sharedStrings!.push(richText.length ? { richText } : text || "");
              } else if (this.options.sharedStrings === "emit") {
                yield { index: index++, text: richText.length ? { richText } : text || "" };
              }

              richText = [];
              font = null;
              text = null;
              inRichText = false;
              break;
          }
        }
      }
    }
  }

  async _parseStyles(entry: Parameters<typeof iterateStream>[0]): Promise<void> {
    this._emitEntry({ type: "styles" });
    if (this.options.styles === "cache") {
      this.styles = new StylesXform();
      await this.styles.parseStream(iterateStream(entry));
    }
  }

  *_parseWorksheet(
    iterator: AsyncIterable<unknown>,
    sheetNo: string
  ): IterableIterator<WorksheetReadyEvent> {
    this._emitEntry({ type: "worksheet", id: sheetNo });
    const worksheetReader = new WorksheetReader({
      workbook: this,
      id: parseInt(sheetNo, 10),
      iterator: iterator as AsyncIterable<never>,
      options: this.options as InternalWorksheetOptions
    });

    const matchingRel = (this.workbookRels || []).find(
      rel => rel.Target === `worksheets/sheet${sheetNo}.xml`
    );
    const matchingSheet =
      matchingRel &&
      this.model &&
      (this.model.sheets || []).find(sheet => sheet.rId === matchingRel.Id);
    if (matchingSheet) {
      worksheetReader.id = matchingSheet.id;
      worksheetReader.name = matchingSheet.name;
      worksheetReader.state = matchingSheet.state;
    }
    if (this.options.worksheets === "emit") {
      yield { eventType: "worksheet", value: worksheetReader };
    }
  }

  *_parseHyperlinks(
    iterator: AsyncIterable<unknown>,
    sheetNo: string
  ): IterableIterator<HyperlinksEvent> {
    this._emitEntry({ type: "hyperlinks", id: sheetNo });
    const hyperlinksReader = new HyperlinkReader({
      workbook: this,
      id: parseInt(sheetNo, 10),
      iterator: iterator as AsyncIterable<never>,
      options: this.options as InternalWorksheetOptions
    });
    if (this.options.hyperlinks === "emit") {
      yield { eventType: "hyperlinks", value: hyperlinksReader };
    }
  }
}

const WorkbookReaderOptionsSchema = {
  worksheets: ["emit", "ignore"],
  sharedStrings: ["cache", "emit", "ignore"],
  hyperlinks: ["cache", "emit", "ignore"],
  styles: ["cache", "ignore"],
  entries: ["emit", "ignore"]
} as const;

export { WorkbookReader, WorkbookReaderOptionsSchema };
