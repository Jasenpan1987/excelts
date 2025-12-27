/**
 * Browser entry point - No Node.js dependencies
 * This version is optimized for browser environments with minimal bundle size
 */

// =============================================================================
// Main Classes (Browser-compatible)
// =============================================================================

export { Workbook } from "./doc/workbook.browser";
export { Worksheet } from "./doc/worksheet";
export { Row } from "./doc/row";
export { Column } from "./doc/column";
export { Cell } from "./doc/cell";
export { Range } from "./doc/range";
export { Image } from "./doc/image";
export * from "./doc/anchor";
export { Table } from "./doc/table";
export { DataValidations } from "./doc/data-validations";

// =============================================================================
// Enums
// =============================================================================

export * from "./doc/enums";

// =============================================================================
// Types
// =============================================================================

// Export all type definitions from types.ts
export * from "./types";

// Export pivot table types (type-only, no runtime dependency)
export type {
  PivotTable,
  PivotTableModel,
  PivotTableSource,
  CacheField,
  DataField,
  PivotTableSubtotal,
  ParsedCacheDefinition,
  ParsedCacheRecords
} from "./doc/pivot-table";

// =============================================================================
// Utilities
// =============================================================================

export * from "./utils/sheet-utils";

// =============================================================================
// CSV support (using native RFC 4180 implementation)
// =============================================================================
export type {
  CsvReadOptions,
  CsvWriteOptions,
  CsvStreamReadOptions,
  CsvStreamWriteOptions
} from "./modules/csv/csv.browser";
export { CsvParserStream, CsvFormatterStream } from "./modules/csv/csv.browser";

// =============================================================================
// Streaming Writer (Browser-compatible)
// Uses cross-platform base implementation without Node.js fs
// =============================================================================

import { WorkbookWriter } from "./stream/workbook-writer.base";
import { WorkbookReader } from "./stream/workbook-reader.base";
import { WorksheetWriter } from "./stream/worksheet-writer";
import { WorksheetReader } from "./stream/worksheet-reader.base";

export { WorkbookWriter, WorkbookReader, WorksheetWriter, WorksheetReader };

// ExcelJS-compatible namespace for streaming
export const stream = {
  xlsx: {
    WorkbookWriter,
    WorkbookReader
  }
};

// =============================================================================
// NOTE: Node.js-only features not available in browser:
// - Reading from file path (use Uint8Array/ArrayBuffer instead)
// - Writing to file path (use stream or toBuffer() instead)
// =============================================================================
