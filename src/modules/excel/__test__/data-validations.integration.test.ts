import { describe, it, expect } from "vitest";
import { readFileSync } from "fs";
import { Workbook } from "../../../index";
import { testFilePath } from "../../../__test__/hehe/test-file-helper";
import { makeTestDataPath } from "../utils/test-data-path";

const excelTestDataPath = makeTestDataPath(import.meta.url, "./data");

describe("DataValidations", () => {
  it("reads a workbook with dataValidation missing type (issue 771)", async () => {
    const wb = new Workbook();
    await wb.xlsx.readFile(excelTestDataPath("test-issue-771.xlsx"));
  });

  it("writes a full-column validation without throwing (issue 1027)", async () => {
    const TEST_XLSX_FILE_NAME = testFilePath("issue-1027.test");

    const wb = new Workbook();
    const ws = wb.addWorksheet("Sheet1");

    const range = "A2:A1048576";
    ws.dataValidations.model[range] = {
      allowBlank: true,
      error: "Please use the drop down to select a valid value",
      errorTitle: "Invalid Selection",
      formulae: ['"Apples,Bananas,Oranges"'],
      showErrorMessage: true,
      type: "list"
    };

    await wb.xlsx.writeFile(TEST_XLSX_FILE_NAME);
  });

  it("pull request 1204 - reads and writes data validations", async () => {
    const TEST_XLSX_FILE_NAME = testFilePath("pr-1204.data-validations.test");

    const wb = new Workbook();
    await wb.xlsx.readFile(excelTestDataPath("test-pr-1204.xlsx"));

    const expected = {
      E1: {
        type: "textLength",
        formulae: [2],
        showInputMessage: true,
        showErrorMessage: true,
        operator: "greaterThan"
      },
      E4: {
        type: "textLength",
        formulae: [2],
        showInputMessage: true,
        showErrorMessage: true,
        operator: "greaterThan"
      }
    };

    const ws = wb.getWorksheet(1);
    expect(ws.dataValidations.model).toEqual(expected);

    await wb.xlsx.writeFile(TEST_XLSX_FILE_NAME);
  });

  describe("ignoreNodes", () => {
    it("readFile ignores dataValidations without blowing up memory (issue 1842)", async () => {
      const wb = new Workbook();
      await wb.xlsx.readFile(excelTestDataPath("test-issue-1842.xlsx"), {
        ignoreNodes: ["dataValidations"]
      });
      expect(true).toBe(true);
    });

    it("load(buffer) ignores dataValidations without blowing up memory (issue 1842)", async () => {
      const buffer = readFileSync(excelTestDataPath("test-issue-1842.xlsx"));
      const wb = new Workbook();
      await wb.xlsx.load(buffer, {
        ignoreNodes: ["dataValidations"]
      });
      expect(true).toBe(true);
    });
  });
});
