/**
 * CSV Worksheet Integration Browser Tests
 *
 * Runs shared CSV worksheet tests in browser environment.
 */

import { describe } from "vitest";
import { Workbook } from "../../doc/workbook.browser";
import {
  parseCsvToWorksheet,
  formatWorksheetToCsv,
  createDefaultValueMapper,
  createDefaultWriteMapper
} from "../../modules/csv/csv.browser";
import {
  runCsvWorksheetTests,
  type CsvWorksheetModuleImports
} from "../../modules/csv/__test__/csv-worksheet.shared";

// =============================================================================
// Run Shared Tests
// =============================================================================
describe("CSV Worksheet - Browser", () => {
  // Type cast is needed because browser Workbook has different private property types
  // than Node.js Workbook, but the public API is identical
  const imports: CsvWorksheetModuleImports = {
    Workbook: Workbook as unknown as CsvWorksheetModuleImports["Workbook"],
    parseCsvToWorksheet,
    formatWorksheetToCsv,
    createDefaultValueMapper,
    createDefaultWriteMapper
  };

  runCsvWorksheetTests(imports);
});
