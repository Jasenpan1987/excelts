/**
 * Utility functions for ExcelTS
 * Provides convenient helper functions for common spreadsheet operations
 * similar to xlsx library's utils API but built on excelts native types
 */

import { Workbook } from "../doc/workbook.js";
import type { Worksheet } from "../doc/worksheet.js";
import { colCache } from "./col-cache.js";
import type { CellValue } from "../types.js";

// =============================================================================
// Types
// =============================================================================

/**
 * Cell address object (0-indexed)
 */
export interface CellAddress {
  /** 0-indexed column number */
  c: number;
  /** 0-indexed row number */
  r: number;
}

/**
 * Range object with start and end addresses
 */
export interface Range {
  /** Start cell (top-left) */
  s: CellAddress;
  /** End cell (bottom-right) */
  e: CellAddress;
}

/**
 * Row data for JSON conversion
 */
export type JSONRow = Record<string, CellValue>;

// =============================================================================
// Cell Address Encoding/Decoding
// =============================================================================

/**
 * Decode column string to 0-indexed number
 * @example decode_col("A") => 0, decode_col("Z") => 25, decode_col("AA") => 26
 */
export function decode_col(colstr: string): number {
  return colCache.l2n(colstr.toUpperCase()) - 1;
}

/**
 * Encode 0-indexed column number to string
 * @example encode_col(0) => "A", encode_col(25) => "Z", encode_col(26) => "AA"
 */
export function encode_col(col: number): string {
  return colCache.n2l(col + 1);
}

/**
 * Decode row string to 0-indexed number
 * @example decode_row("1") => 0, decode_row("10") => 9
 */
export function decode_row(rowstr: string): number {
  return parseInt(rowstr, 10) - 1;
}

/**
 * Encode 0-indexed row number to string
 * @example encode_row(0) => "1", encode_row(9) => "10"
 */
export function encode_row(row: number): string {
  return String(row + 1);
}

/**
 * Decode cell address string to CellAddress object
 * @example decode_cell("A1") => {c: 0, r: 0}, decode_cell("B2") => {c: 1, r: 1}
 */
export function decode_cell(cstr: string): CellAddress {
  const addr = colCache.decodeAddress(cstr.toUpperCase());
  return { c: addr.col - 1, r: addr.row - 1 };
}

/**
 * Encode CellAddress object to cell address string
 * @example encode_cell({c: 0, r: 0}) => "A1", encode_cell({c: 1, r: 1}) => "B2"
 */
export function encode_cell(cell: CellAddress): string {
  return colCache.encodeAddress(cell.r + 1, cell.c + 1);
}

/**
 * Decode range string to Range object
 * @example decode_range("A1:B2") => {s: {c: 0, r: 0}, e: {c: 1, r: 1}}
 */
export function decode_range(range: string): Range {
  const idx = range.indexOf(":");
  if (idx === -1) {
    const cell = decode_cell(range);
    return { s: cell, e: { ...cell } };
  }
  return {
    s: decode_cell(range.slice(0, idx)),
    e: decode_cell(range.slice(idx + 1))
  };
}

/**
 * Encode Range object to range string
 */
export function encode_range(range: Range): string;
export function encode_range(start: CellAddress, end: CellAddress): string;
export function encode_range(startOrRange: CellAddress | Range, end?: CellAddress): string {
  if (end === undefined) {
    const range = startOrRange as Range;
    return encode_range(range.s, range.e);
  }
  const start = startOrRange as CellAddress;
  const startStr = encode_cell(start);
  const endStr = encode_cell(end);
  return startStr === endStr ? startStr : `${startStr}:${endStr}`;
}

// =============================================================================
// Sheet/JSON Conversion
// =============================================================================

export interface JSON2SheetOpts {
  /** Header order (default: keys from first object) */
  header?: string[];
  /** Skip header row */
  skipHeader?: boolean;
  /** Starting row (1-indexed, default: 1) */
  origin?: number;
}

/**
 * Convert JSON array to worksheet
 * @example
 * const ws = json_to_sheet(workbook, "Sheet1", [{name: "Alice", age: 30}])
 */
export function json_to_sheet(
  workbook: Workbook,
  sheetName: string,
  data: JSONRow[],
  opts?: JSON2SheetOpts
): Worksheet {
  const o = opts || {};
  const worksheet = workbook.addWorksheet(sheetName);

  if (data.length === 0) {
    return worksheet;
  }

  // Determine headers
  const headers = o.header || Object.keys(data[0]);
  let rowNum = o.origin || 1;

  // Write header row
  if (!o.skipHeader) {
    headers.forEach((h, colIdx) => {
      worksheet.getCell(rowNum, colIdx + 1).value = h;
    });
    rowNum++;
  }

  // Write data rows
  for (const row of data) {
    headers.forEach((key, colIdx) => {
      const val = row[key];
      if (val !== undefined) {
        worksheet.getCell(rowNum, colIdx + 1).value = val;
      }
    });
    rowNum++;
  }

  return worksheet;
}

export interface Sheet2JSONOpts {
  /** Row number of header (1-indexed, default: 1) */
  header?: number;
  /** Use specified range (e.g., "A1:C10") */
  range?: string;
  /** Default value for empty cells */
  defval?: CellValue;
  /** Skip blank rows */
  blankrows?: boolean;
}

/**
 * Convert worksheet to JSON array
 * @example
 * const data = sheet_to_json(worksheet)
 * // => [{name: "Alice", age: 30}, {name: "Bob", age: 25}]
 */
export function sheet_to_json<T = JSONRow>(worksheet: Worksheet, opts?: Sheet2JSONOpts): T[] {
  const o = opts || {};
  const headerRow = o.header || 1;

  // Determine range
  let startRow = 1;
  let endRow = worksheet.rowCount;
  let startCol = 1;
  let endCol = worksheet.columnCount;

  if (o.range) {
    const r = decode_range(o.range);
    startRow = r.s.r + 1;
    endRow = r.e.r + 1;
    startCol = r.s.c + 1;
    endCol = r.e.c + 1;
  }

  if (endRow < startRow || endCol < startCol) {
    return [];
  }

  // Read headers
  const headers: string[] = [];
  for (let col = startCol; col <= endCol; col++) {
    const cell = worksheet.getCell(headerRow, col);
    const val = cell.value;
    headers.push(val != null ? String(val) : `__EMPTY_${col - startCol}`);
  }

  // Read data rows
  const result: T[] = [];
  const dataStartRow = Math.max(startRow, headerRow + 1);

  for (let row = dataStartRow; row <= endRow; row++) {
    const rowData: Record<string, CellValue> = {};
    let isEmpty = true;

    for (let col = startCol; col <= endCol; col++) {
      const cell = worksheet.getCell(row, col);
      const val = cell.value;
      const key = headers[col - startCol];

      if (val != null) {
        rowData[key] = val;
        isEmpty = false;
      } else if (o.defval !== undefined) {
        rowData[key] = o.defval;
      }
    }

    if (isEmpty && o.blankrows === false) {
      continue;
    }

    result.push(rowData as T);
  }

  return result;
}

// =============================================================================
// Sheet to CSV
// =============================================================================

export interface Sheet2CSVOpts {
  /** Field separator (default: ",") */
  FS?: string;
  /** Record separator (default: "\n") */
  RS?: string;
  /** Skip blank rows */
  blankrows?: boolean;
  /** Force quote all fields */
  forceQuotes?: boolean;
}

/**
 * Convert worksheet to CSV string
 */
export function sheet_to_csv(worksheet: Worksheet, opts?: Sheet2CSVOpts): string {
  const o = opts || {};
  const FS = o.FS ?? ",";
  const RS = o.RS ?? "\n";
  const rows: string[] = [];

  worksheet.eachRow({ includeEmpty: o.blankrows !== false }, (row, rowNumber) => {
    const cells: string[] = [];
    let isEmpty = true;

    row.eachCell({ includeEmpty: true }, (cell, colNumber) => {
      let val = "";
      if (cell.value != null) {
        if (cell.value instanceof Date) {
          val = cell.value.toISOString();
        } else if (typeof cell.value === "object") {
          // Handle rich text, formula results, etc.
          if ("result" in cell.value) {
            val = String(cell.value.result ?? "");
          } else if ("text" in cell.value) {
            val = String(cell.value.text ?? "");
          } else if ("richText" in cell.value) {
            val = (cell.value.richText as Array<{ text: string }>).map(r => r.text).join("");
          } else {
            val = String(cell.value);
          }
        } else {
          val = String(cell.value);
        }
        isEmpty = false;
      }

      // Quote if necessary
      const needsQuote =
        o.forceQuotes ||
        val.includes(FS) ||
        val.includes('"') ||
        val.includes("\n") ||
        val.includes("\r");

      if (needsQuote) {
        val = `"${val.replace(/"/g, '""')}"`;
      }

      cells.push(val);
    });

    // Pad cells to match column count
    while (cells.length < worksheet.columnCount) {
      cells.push("");
    }

    if (!isEmpty || o.blankrows !== false) {
      rows.push(cells.join(FS));
    }
  });

  return rows.join(RS);
}

// =============================================================================
// Workbook Functions
// =============================================================================

/**
 * Create a new workbook
 */
export function book_new(): Workbook {
  return new Workbook();
}

/**
 * Append worksheet to workbook (alias for workbook.addWorksheet)
 */
export function book_append_sheet(
  workbook: Workbook,
  name?: string,
  options?: Parameters<Workbook["addWorksheet"]>[1]
): Worksheet {
  return workbook.addWorksheet(name, options);
}

// =============================================================================
// Array of Arrays Conversion
// =============================================================================

export interface AOA2SheetOpts {
  /** Starting row (1-indexed, default: 1) */
  origin?: number;
}

/**
 * Convert array of arrays to worksheet
 * @example
 * const ws = aoa_to_sheet(workbook, "Sheet1", [["Name", "Age"], ["Alice", 30]])
 */
export function aoa_to_sheet(
  workbook: Workbook,
  sheetName: string,
  data: CellValue[][],
  opts?: AOA2SheetOpts
): Worksheet {
  const o = opts || {};
  const worksheet = workbook.addWorksheet(sheetName);
  const startRow = o.origin || 1;

  data.forEach((row, rowIdx) => {
    if (!row) {
      return;
    }
    row.forEach((val, colIdx) => {
      if (val !== undefined) {
        worksheet.getCell(startRow + rowIdx, colIdx + 1).value = val;
      }
    });
  });

  return worksheet;
}

/**
 * Convert worksheet to array of arrays
 */
export function sheet_to_aoa(worksheet: Worksheet): CellValue[][] {
  const result: CellValue[][] = [];

  worksheet.eachRow({ includeEmpty: true }, (row, rowNumber) => {
    const rowData: CellValue[] = [];
    row.eachCell({ includeEmpty: true }, (cell, colNumber) => {
      rowData[colNumber - 1] = cell.value;
    });
    result[rowNumber - 1] = rowData;
  });

  return result;
}

// =============================================================================
// Export utils object
// =============================================================================

export const utils = {
  // Cell encoding/decoding
  decode_col,
  encode_col,
  decode_row,
  encode_row,
  decode_cell,
  encode_cell,
  decode_range,
  encode_range,

  // Sheet/JSON conversion
  json_to_sheet,
  sheet_to_json,
  sheet_to_csv,
  aoa_to_sheet,
  sheet_to_aoa,

  // Workbook functions
  book_new,
  book_append_sheet
};
