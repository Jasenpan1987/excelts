import { colCache, type DecodedRange } from "../utils/col-cache";
import { Range, type RangeInput } from "./range";
import { Row, type RowModel } from "./row";
import { Column, type ColumnModel, type ColumnDefn } from "./column";
import type { Cell, FormulaResult, FormulaValueData } from "./cell";
import { Enums } from "./enums";
import { Image, type ImageModel } from "./image";
import { Table, type TableModel } from "./table";
import { DataValidations } from "./data-validations";
import { Encryptor } from "../utils/encryptor";
import { uint8ArrayToBase64 } from "../utils/utils";
import { makePivotTable, type PivotTable, type PivotTableModel } from "./pivot-table";
import { copyStyle } from "../utils/copy-style";
import type { Workbook } from "./workbook";
import type {
  AddImageRange,
  AutoFilter,
  CellValue,
  ColBreak,
  ConditionalFormattingOptions,
  DataValidation,
  RowBreak,
  RowValues,
  TableProperties,
  WorksheetProperties,
  WorksheetView
} from "../types";

// Type for data validation model - maps address to validation
type DataValidationModel = { [address: string]: DataValidation | undefined };

interface SheetProtection {
  sheet?: boolean;
  objects?: boolean;
  scenarios?: boolean;
  selectLockedCells?: boolean;
  selectUnlockedCells?: boolean;
  formatCells?: boolean;
  formatColumns?: boolean;
  formatRows?: boolean;
  insertColumns?: boolean;
  insertRows?: boolean;
  insertHyperlinks?: boolean;
  deleteColumns?: boolean;
  deleteRows?: boolean;
  sort?: boolean;
  autoFilter?: boolean;
  pivotTables?: boolean;
  algorithmName?: string;
  hashValue?: string;
  saltValue?: string;
  spinCount?: number;
}

interface WorksheetOptions {
  workbook?: Workbook;
  id?: number;
  orderNo?: number;
  name?: string;
  state?: string;
  properties?: Partial<WorksheetProperties>;
  pageSetup?: Partial<PageSetup>;
  headerFooter?: Partial<HeaderFooter>;
  views?: Partial<WorksheetView>[];
  autoFilter?: AutoFilter | null;
}

interface PageSetupMargins {
  left: number;
  right: number;
  top: number;
  bottom: number;
  header: number;
  footer: number;
}

interface PageSetup {
  margins: PageSetupMargins;
  orientation: string;
  horizontalDpi: number;
  verticalDpi: number;
  fitToPage: boolean;
  pageOrder: string;
  blackAndWhite: boolean;
  draft: boolean;
  cellComments: string;
  errors: string;
  scale: number;
  fitToWidth: number;
  fitToHeight: number;
  paperSize?: number;
  showRowColHeaders: boolean;
  showGridLines: boolean;
  firstPageNumber?: number;
  horizontalCentered: boolean;
  verticalCentered: boolean;
  rowBreaks: RowBreak[];
  printTitlesRow?: string;
  printTitlesColumn?: string;
}

interface HeaderFooter {
  differentFirst: boolean;
  differentOddEven: boolean;
  oddHeader: string | null;
  oddFooter: string | null;
  evenHeader: string | null;
  evenFooter: string | null;
  firstHeader: string | null;
  firstFooter: string | null;
}

interface WorksheetModel {
  id: number;
  name: string;
  dataValidations: DataValidationModel;
  properties: Partial<WorksheetProperties>;
  state: string;
  pageSetup: PageSetup;
  headerFooter: HeaderFooter;
  rowBreaks: RowBreak[];
  colBreaks: ColBreak[];
  views: Partial<WorksheetView>[];
  autoFilter: AutoFilter | null;
  media: ImageModel[];
  sheetProtection: SheetProtection | null;
  tables: TableModel[];
  pivotTables: PivotTable[];
  conditionalFormattings: ConditionalFormattingOptions[];
  cols?: ColumnModel[];
  rows?: RowModel[];
  dimensions?: Range;
  merges?: string[];
  mergeCells?: string[];
}

// Worksheet requirements
//  Operate as sheet inside workbook or standalone
//  Load and Save from file and stream
//  Access/Add/Delete individual cells
//  Manage column widths and row heights

class Worksheet {
  // Type declarations only - no runtime overhead
  declare private _workbook: Workbook;
  declare public id: number;
  declare public orderNo: number;
  declare private _name: string;
  declare public state: string;
  declare private _rows: Row[];
  declare private _columns: Column[] | null;
  declare private _keys: { [key: string]: Column };
  declare private _merges: { [key: string]: Range };
  declare public rowBreaks: RowBreak[];
  declare public colBreaks: ColBreak[];
  declare public properties: Partial<WorksheetProperties>;
  declare public pageSetup: PageSetup;
  declare public headerFooter: HeaderFooter;
  declare public dataValidations: DataValidations;
  declare public views: Partial<WorksheetView>[];
  declare public autoFilter: AutoFilter | null;
  declare private _media: Image[];
  declare public sheetProtection: SheetProtection | null;
  declare public tables: { [key: string]: Table };
  declare public pivotTables: PivotTable[];
  declare public conditionalFormattings: ConditionalFormattingOptions[];
  declare private _headerRowCount?: number;

  constructor(options: WorksheetOptions) {
    options = options || {};
    this._workbook = options.workbook;

    // in a workbook, each sheet will have a number
    this.id = options.id || 0;
    this.orderNo = options.orderNo || 0;

    // and a name - use the setter to ensure validation and truncation
    this.name = options.name || `sheet${this.id}`;

    // add a state
    this.state = options.state || "visible";

    // rows allows access organised by row. Sparse array of arrays indexed by row-1, col
    // Note: _rows is zero based. Must subtract 1 to go from cell.row to index
    this._rows = [];

    // column definitions
    this._columns = null;

    // column keys (addRow convenience): key ==> this._collumns index
    this._keys = {};

    // keep record of all merges
    this._merges = {};

    // record of all row and column pageBreaks
    this.rowBreaks = [];
    this.colBreaks = [];

    // for tabColor, default row height, outline levels, etc
    this.properties = Object.assign(
      {},
      {
        defaultRowHeight: 15,
        dyDescent: 55,
        outlineLevelCol: 0,
        outlineLevelRow: 0
      },
      options.properties
    );

    // for all things printing
    this.pageSetup = Object.assign(
      {},
      {
        margins: { left: 0.7, right: 0.7, top: 0.75, bottom: 0.75, header: 0.3, footer: 0.3 },
        orientation: "portrait",
        horizontalDpi: 4294967295,
        verticalDpi: 4294967295,
        fitToPage: !!(
          options.pageSetup &&
          (options.pageSetup.fitToWidth || options.pageSetup.fitToHeight) &&
          !options.pageSetup.scale
        ),
        pageOrder: "downThenOver",
        blackAndWhite: false,
        draft: false,
        cellComments: "None",
        errors: "displayed",
        scale: 100,
        fitToWidth: 1,
        fitToHeight: 1,
        paperSize: undefined,
        showRowColHeaders: false,
        showGridLines: false,
        firstPageNumber: undefined,
        horizontalCentered: false,
        verticalCentered: false,
        rowBreaks: null,
        colBreaks: null
      },
      options.pageSetup
    );

    this.headerFooter = Object.assign(
      {},
      {
        differentFirst: false,
        differentOddEven: false,
        oddHeader: null,
        oddFooter: null,
        evenHeader: null,
        evenFooter: null,
        firstHeader: null,
        firstFooter: null
      },
      options.headerFooter
    );

    this.dataValidations = new DataValidations();

    // for freezepanes, split, zoom, gridlines, etc
    this.views = options.views || [];

    this.autoFilter = options.autoFilter || null;

    // for images, etc
    this._media = [];

    // worksheet protection
    this.sheetProtection = null;

    // for tables
    this.tables = {};

    this.pivotTables = [];

    this.conditionalFormattings = [];
  }

  get name(): string {
    return this._name;
  }

  set name(name: string | undefined) {
    if (name === undefined) {
      name = `sheet${this.id}`;
    }

    if (this._name === name) {
      return;
    }

    if (typeof name !== "string") {
      throw new Error("The name has to be a string.");
    }

    if (name === "") {
      throw new Error("The name can't be empty.");
    }

    if (name === "History") {
      throw new Error('The name "History" is protected. Please use a different name.');
    }

    // Illegal character in worksheet name: asterisk (*), question mark (?),
    // colon (:), forward slash (/ \), or bracket ([])
    if (/[*?:/\\[\]]/.test(name)) {
      throw new Error(
        `Worksheet name ${name} cannot include any of the following characters: * ? : \\ / [ ]`
      );
    }

    if (/(^')|('$)/.test(name)) {
      throw new Error(
        `The first or last character of worksheet name cannot be a single quotation mark: ${name}`
      );
    }

    if (name && name.length > 31) {
      if (process.env.NODE_ENV !== "production") {
        console.warn(`Worksheet name ${name} exceeds 31 chars. This will be truncated`);
      }
      name = name.substring(0, 31);
    }

    if (this._workbook.worksheets.find(ws => ws && ws.name.toLowerCase() === name.toLowerCase())) {
      throw new Error(`Worksheet name already exists: ${name}`);
    }

    this._name = name;
  }

  /**
   * The workbook that contains this worksheet
   */
  get workbook(): Workbook {
    return this._workbook;
  }

  /**
   * When you're done with this worksheet, call this to remove from workbook
   */
  destroy(): void {
    this._workbook.removeWorksheetEx(this);
  }

  /**
   * Get the bounding range of the cells in this worksheet
   */
  get dimensions(): Range {
    const dimensions = new Range();
    this._rows.forEach(row => {
      if (row) {
        const rowDims = row.dimensions;
        if (rowDims) {
          dimensions.expand(row.number, rowDims.min, row.number, rowDims.max);
        }
      }
    });
    return dimensions;
  }

  // =========================================================================
  // Columns

  /**
   * Get the current columns array
   */
  get columns(): Column[] {
    return this._columns;
  }

  /**
   * Add column headers and define column keys and widths.
   *
   * Note: these column structures are a workbook-building convenience only,
   * apart from the column width, they will not be fully persisted.
   */
  set columns(value: ColumnDefn[]) {
    // calculate max header row count
    this._headerRowCount = value.reduce((pv, cv) => {
      const headerCount = Array.isArray(cv.header) ? cv.header.length : cv.header ? 1 : 0;
      return Math.max(pv, headerCount);
    }, 0);

    // construct Column objects
    let count = 1;
    const columns: Column[] = (this._columns = []);
    value.forEach(defn => {
      const column = new Column(this, count++, false);
      columns.push(column);
      column.defn = defn;
    });
  }

  getColumnKey(key: string): Column | undefined {
    return this._keys[key];
  }

  setColumnKey(key: string, value: Column): void {
    this._keys[key] = value;
  }

  deleteColumnKey(key: string): void {
    delete this._keys[key];
  }

  eachColumnKey(f: (column: Column, key: string) => void): void {
    Object.keys(this._keys).forEach(key => f(this._keys[key], key));
  }

  /**
   * Access an individual column by key, letter and 1-based column number
   */
  getColumn(c: string | number): Column {
    let colNum: number;
    if (typeof c === "string") {
      // if it matches a key'd column, return that
      const col = this._keys[c];
      if (col) {
        return col;
      }

      // otherwise, assume letter
      colNum = colCache.l2n(c);
    } else {
      colNum = c;
    }
    if (!this._columns) {
      this._columns = [];
    }
    if (colNum > this._columns.length) {
      let n = this._columns.length + 1;
      while (n <= colNum) {
        this._columns.push(new Column(this, n++));
      }
    }
    return this._columns[colNum - 1];
  }

  /**
   * Cut one or more columns (columns to the right are shifted left)
   * and optionally insert more
   *
   * If column properties have been defined, they will be cut or moved accordingly
   *
   * Known Issue: If a splice causes any merged cells to move, the results may be unpredictable
   *
   * Also: If the worksheet has more rows than values in the column inserts,
   * the rows will still be shifted as if the values existed
   */
  spliceColumns(start: number, count: number, ...inserts: CellValue[][]): void {
    const rows = this._rows;
    const nRows = rows.length;
    if (inserts.length > 0) {
      // must iterate over all rows whether they exist yet or not
      for (let i = 0; i < nRows; i++) {
        const insertValues = inserts.map(insert => insert[i] || null);
        const row = this.getRow(i + 1);
        row.splice(start, count, ...insertValues);
      }
    } else {
      // nothing to insert, so just splice all rows
      this._rows.forEach(r => {
        if (r) {
          r.splice(start, count);
        }
      });
    }

    // splice column definitions
    const nExpand = inserts.length - count;
    const nKeep = start + count;
    const nEnd = this._columns ? this._columns.length : 0;
    if (nExpand < 0) {
      for (let i = start + inserts.length; i <= nEnd; i++) {
        this.getColumn(i).defn = this.getColumn(i - nExpand).defn;
      }
    } else if (nExpand > 0) {
      for (let i = nEnd; i >= nKeep; i--) {
        this.getColumn(i + nExpand).defn = this.getColumn(i).defn;
      }
    }
    for (let i = start; i < start + inserts.length; i++) {
      this.getColumn(i).defn = undefined;
    }

    // account for defined names
    this.workbook.definedNames.spliceColumns(this.name, start, count, inserts.length);
  }

  /**
   * Get the last column in a worksheet
   */
  get lastColumn(): Column {
    return this.getColumn(this.columnCount);
  }

  /**
   * The total column size of the document. Equal to the maximum cell count from all of the rows
   */
  get columnCount(): number {
    let maxCount = 0;
    this.eachRow(row => {
      maxCount = Math.max(maxCount, row.cellCount);
    });
    return maxCount;
  }

  /**
   * A count of the number of columns that have values
   */
  get actualColumnCount(): number {
    // performance nightmare - for each row, counts all the columns used
    const counts: boolean[] = [];
    let count = 0;
    this.eachRow(row => {
      row.eachCell(({ col }: { col: number }) => {
        if (!counts[col]) {
          counts[col] = true;
          count++;
        }
      });
    });
    return count;
  }

  // =========================================================================
  // Rows

  _commitRow(row: Row): void {
    // nop - allows streaming reader to fill a document
  }

  get _lastRowNumber(): number {
    // need to cope with results of splice
    const rows = this._rows;
    let n = rows.length;
    while (n > 0 && rows[n - 1] === undefined) {
      n--;
    }
    return n;
  }

  get _nextRow(): number {
    return this._lastRowNumber + 1;
  }

  /**
   * Get the last editable row in a worksheet (or undefined if there are none)
   */
  get lastRow(): Row | undefined {
    if (this._rows.length) {
      return this._rows[this._rows.length - 1];
    }
    return undefined;
  }

  /**
   * Tries to find and return row for row number, else undefined
   *
   * @param r - The 1-indexed row number
   */
  findRow(r: number): Row | undefined {
    return this._rows[r - 1];
  }

  /**
   * Tries to find and return rows for row number start and length, else undefined
   *
   * @param start - The 1-indexed starting row number
   * @param length - The length of the expected array
   */
  findRows(start: number, length: number): (Row | undefined)[] {
    return this._rows.slice(start - 1, start - 1 + length);
  }

  /**
   * The total row size of the document. Equal to the row number of the last row that has values.
   */
  get rowCount(): number {
    return this._lastRowNumber;
  }

  /**
   * A count of the number of rows that have values. If a mid-document row is empty, it will not be included in the count.
   */
  get actualRowCount(): number {
    // counts actual rows that have actual data
    let count = 0;
    this.eachRow(() => {
      count++;
    });
    return count;
  }

  // get a row by row number.
  getRow(r: number): any {
    let row = this._rows[r - 1];
    if (!row) {
      row = this._rows[r - 1] = new Row(this, r);
    }
    return row;
  }

  // get multiple rows by row number.
  getRows(start: number, length: number): any[] | undefined {
    if (length < 1) {
      return undefined;
    }
    const rows: any[] = [];
    for (let i = start; i < start + length; i++) {
      rows.push(this.getRow(i));
    }
    return rows;
  }

  addRow(value: any, style: string = "n"): any {
    const rowNo = this._nextRow;
    const row = this.getRow(rowNo);
    row.values = value;
    this._setStyleOption(rowNo, style[0] === "i" ? style : "n");
    return row;
  }

  addRows(value: any[], style: string = "n"): any[] {
    const rows: Row[] = [];
    value.forEach(row => {
      rows.push(this.addRow(row, style));
    });
    return rows;
  }

  insertRow(pos: number, value: any, style: string = "n"): any {
    this.spliceRows(pos, 0, value);
    this._setStyleOption(pos, style);
    return this.getRow(pos);
  }

  insertRows(pos: number, values: any[], style: string = "n"): Row[] | undefined {
    this.spliceRows(pos, 0, ...values);
    if (style !== "n") {
      // copy over the styles
      for (let i = 0; i < values.length; i++) {
        if (style[0] === "o" && this.findRow(values.length + pos + i) !== undefined) {
          this._copyStyle(values.length + pos + i, pos + i, style[1] === "+");
        } else if (style[0] === "i" && this.findRow(pos - 1) !== undefined) {
          this._copyStyle(pos - 1, pos + i, style[1] === "+");
        }
      }
    }
    return this.getRows(pos, values.length);
  }

  // set row at position to same style as of either pervious row (option 'i') or next row (option 'o')
  _setStyleOption(pos: number, style: string = "n"): void {
    if (style[0] === "o" && this.findRow(pos + 1) !== undefined) {
      this._copyStyle(pos + 1, pos, style[1] === "+");
    } else if (style[0] === "i" && this.findRow(pos - 1) !== undefined) {
      this._copyStyle(pos - 1, pos, style[1] === "+");
    }
  }

  _copyStyle(src: number, dest: number, styleEmpty: boolean = false): void {
    const rSrc = this.getRow(src);
    const rDst = this.getRow(dest);
    rDst.style = copyStyle(rSrc.style);
    rSrc.eachCell({ includeEmpty: styleEmpty }, (cell: Cell, colNumber: number) => {
      rDst.getCell(colNumber).style = copyStyle(cell.style);
    });
    rDst.height = rSrc.height;
  }

  /**
   * Duplicate rows and insert new rows
   */
  duplicateRow(rowNum: number, count: number, insert: boolean = false): void {
    // create count duplicates of rowNum
    // either inserting new or overwriting existing rows

    const rSrc = this._rows[rowNum - 1];
    const inserts = Array.from<RowValues>({ length: count }).fill(rSrc.values);
    this.spliceRows(rowNum + 1, insert ? 0 : count, ...inserts);

    // now copy styles...
    for (let i = 0; i < count; i++) {
      const rDst = this._rows[rowNum + i];
      rDst.style = rSrc.style;
      rDst.height = rSrc.height;
      rSrc.eachCell({ includeEmpty: true }, (cell: Cell, colNumber: number) => {
        rDst.getCell(colNumber).style = cell.style;
      });
    }
  }

  /**
   * Cut one or more rows (rows below are shifted up)
   * and optionally insert more
   *
   * Known Issue: If a splice causes any merged cells to move, the results may be unpredictable
   */
  spliceRows(start: number, count: number, ...inserts: RowValues[]): void {
    // same problem as row.splice, except worse.
    const nKeep = start + count;
    const nInserts = inserts.length;
    const nExpand = nInserts - count;
    const nEnd = this._rows.length;
    let i: number;
    let rSrc: Row | undefined;
    if (nExpand < 0) {
      // remove rows
      if (start === nEnd) {
        this._rows[nEnd - 1] = undefined;
      }
      for (i = nKeep; i <= nEnd; i++) {
        rSrc = this._rows[i - 1];
        if (rSrc) {
          const rDst = this.getRow(i + nExpand);
          rDst.values = rSrc.values;
          rDst.style = rSrc.style;
          rDst.height = rSrc.height;
          rSrc.eachCell({ includeEmpty: true }, (cell: Cell, colNumber: number) => {
            rDst.getCell(colNumber).style = cell.style;
          });
          this._rows[i - 1] = undefined;
        } else {
          this._rows[i + nExpand - 1] = undefined;
        }
      }
    } else if (nExpand > 0) {
      // insert new cells
      for (i = nEnd; i >= nKeep; i--) {
        rSrc = this._rows[i - 1];
        if (rSrc) {
          const rDst = this.getRow(i + nExpand);
          rDst.values = rSrc.values;
          rDst.style = rSrc.style;
          rDst.height = rSrc.height;
          rSrc.eachCell({ includeEmpty: true }, (cell: Cell, colNumber: number) => {
            rDst.getCell(colNumber).style = cell.style;

            // remerge cells accounting for insert offset
            if (cell.type === Enums.ValueType.Merge) {
              const cellToBeMerged = this.getRow(cell.row + nInserts).getCell(colNumber);
              const prevMaster = cell.master;
              const newMaster = this.getRow(prevMaster.row + nInserts).getCell(prevMaster.col);
              cellToBeMerged.merge(newMaster);
            }
          });
        } else {
          this._rows[i + nExpand - 1] = undefined;
        }
      }
    }

    // now copy over the new values
    for (i = 0; i < nInserts; i++) {
      const rDst = this.getRow(start + i);
      rDst.style = {};
      rDst.values = inserts[i];
    }

    // account for defined names
    this.workbook.definedNames.spliceRows(this.name, start, count, nInserts);
  }

  /**
   * Iterate over all rows that have values in a worksheet
   */
  eachRow(callback: (row: Row, rowNumber: number) => void): void;
  /**
   * Iterate over all rows (including empty rows) in a worksheet
   */
  eachRow(opt: { includeEmpty?: boolean }, callback: (row: Row, rowNumber: number) => void): void;
  eachRow(
    optOrCallback: { includeEmpty?: boolean } | ((row: Row, rowNumber: number) => void),
    maybeCallback?: (row: Row, rowNumber: number) => void
  ): void {
    let options: { includeEmpty?: boolean } | undefined;
    let callback: (row: Row, rowNumber: number) => void;
    if (typeof optOrCallback === "function") {
      callback = optOrCallback;
    } else {
      options = optOrCallback;
      callback = maybeCallback!;
    }
    if (options && options.includeEmpty) {
      const n = this._rows.length;
      for (let i = 1; i <= n; i++) {
        callback(this.getRow(i), i);
      }
    } else {
      this._rows.forEach(row => {
        if (row && row.hasValues) {
          callback(row, row.number);
        }
      });
    }
  }

  /**
   * Return all rows as sparse array
   */
  getSheetValues(): CellValue[][] {
    const rows: CellValue[][] = [];
    this._rows.forEach(row => {
      if (row) {
        rows[row.number] = row.values;
      }
    });
    return rows;
  }

  // =========================================================================
  // Cells

  /**
   * Returns the cell at [r,c] or address given by r. If not found, return undefined
   */
  findCell(r: number | string, c?: number): Cell | undefined {
    const address = colCache.getAddress(r, c);
    const row = this._rows[address.row - 1];
    return row ? row.findCell(address.col) : undefined;
  }

  /**
   * Get or create cell at [r,c] or address given by r
   */
  getCell(r: number | string, c?: number): Cell {
    const address = colCache.getAddress(r, c);
    const row = this.getRow(address.row);
    return row.getCellEx(address);
  }

  // =========================================================================
  // Merge

  /**
   * Merge cells, either:
   *
   * tlbr string, e.g. `'A4:B5'`
   *
   * tl string, br string, e.g. `'G10', 'H11'`
   *
   * t, l, b, r numbers, e.g. `10,11,12,13`
   */
  mergeCells(...cells: RangeInput[]): void {
    const dimensions = new Range(cells);
    this._mergeCellsInternal(dimensions);
  }

  mergeCellsWithoutStyle(...cells: RangeInput[]): void {
    const dimensions = new Range(cells);
    this._mergeCellsInternal(dimensions, true);
  }

  _mergeCellsInternal(dimensions: Range, ignoreStyle?: boolean): void {
    // check cells aren't already merged
    Object.values(this._merges).forEach((merge: Range) => {
      if (merge.intersects(dimensions)) {
        throw new Error("Cannot merge already merged cells");
      }
    });

    // apply merge
    const master = this.getCell(dimensions.top, dimensions.left);
    for (let i = dimensions.top; i <= dimensions.bottom; i++) {
      for (let j = dimensions.left; j <= dimensions.right; j++) {
        // merge all but the master cell
        if (i > dimensions.top || j > dimensions.left) {
          this.getCell(i, j).merge(master, ignoreStyle);
        }
      }
    }

    // index merge
    this._merges[master.address] = dimensions;
  }

  _unMergeMaster(master: Cell): void {
    // master is always top left of a rectangle
    const merge = this._merges[master.address];
    if (merge) {
      for (let i = merge.top; i <= merge.bottom; i++) {
        for (let j = merge.left; j <= merge.right; j++) {
          this.getCell(i, j).unmerge();
        }
      }
      delete this._merges[master.address];
    }
  }

  get hasMerges(): boolean {
    // return true if this._merges has a merge object
    return Object.values(this._merges).some(Boolean);
  }

  /**
   * Scan the range and if any cell is part of a merge, un-merge the group.
   * Note this function can affect multiple merges and merge-blocks are
   * atomic - either they're all merged or all un-merged.
   */
  unMergeCells(...cells: RangeInput[]): void {
    const dimensions = new Range(cells);

    // find any cells in that range and unmerge them
    for (let i = dimensions.top; i <= dimensions.bottom; i++) {
      for (let j = dimensions.left; j <= dimensions.right; j++) {
        const cell = this.findCell(i, j);
        if (cell) {
          if (cell.type === Enums.ValueType.Merge) {
            // this cell merges to another master
            this._unMergeMaster(cell.master);
          } else if (this._merges[cell.address]) {
            // this cell is a master
            this._unMergeMaster(cell);
          }
        }
      }
    }
  }

  // ===========================================================================
  // Shared/Array Formula
  fillFormula(
    range: string,
    formula: string,
    results?:
      | FormulaResult[][]
      | FormulaResult[]
      | ((row: number, col: number) => FormulaResult | undefined),
    shareType: string = "shared"
  ): void {
    // Define formula for top-left cell and share to rest
    const decoded = colCache.decode(range) as DecodedRange;
    const { top, left, bottom, right } = decoded;
    const width = right - left + 1;
    const masterAddress = colCache.encodeAddress(top, left);
    const isShared = shareType === "shared";

    // work out result accessor
    let getResult: (row: number, col: number) => FormulaResult | undefined;
    if (typeof results === "function") {
      getResult = results;
    } else if (Array.isArray(results)) {
      if (Array.isArray(results[0])) {
        getResult = (row: number, col: number) =>
          (results as FormulaResult[][])[row - top][col - left];
      } else {
        getResult = (row: number, col: number) =>
          (results as FormulaResult[])[(row - top) * width + (col - left)];
      }
    } else {
      getResult = () => undefined;
    }
    let first = true;
    for (let r = top; r <= bottom; r++) {
      for (let c = left; c <= right; c++) {
        if (first) {
          const cell = this.getCell(r, c);
          const formulaValue: FormulaValueData = {
            shareType,
            formula,
            ref: range,
            result: getResult(r, c)
          };
          cell.value = formulaValue as CellValue;
          first = false;
        } else {
          this.getCell(r, c).value = isShared
            ? {
                sharedFormula: masterAddress,
                result: getResult(r, c)
              }
            : getResult(r, c);
        }
      }
    }
  }

  // =========================================================================
  // Images

  /**
   * Using the image id from `Workbook.addImage`,
   * embed an image within the worksheet to cover a range
   */
  addImage(imageId: string | number, range: AddImageRange): void {
    const model = {
      type: "image",
      imageId: String(imageId),
      range
    };
    this._media.push(new Image(this, model));
  }

  getImages(): Image[] {
    return this._media.filter(m => m.type === "image");
  }

  /**
   * Using the image id from `Workbook.addImage`, set the background to the worksheet
   */
  addBackgroundImage(imageId: string | number): void {
    const model = {
      type: "background",
      imageId: String(imageId)
    };
    this._media.push(new Image(this, model));
  }

  getBackgroundImageId(): string | undefined {
    const image = this._media.find(m => m.type === "background");
    return image && image.imageId;
  }

  // =========================================================================
  // Worksheet Protection

  /**
   * Protect the worksheet with optional password and options
   */
  protect(password?: string, options?: Partial<SheetProtection>): Promise<void> {
    // TODO: make this function truly async
    // perhaps marshal to worker thread or something
    return new Promise(resolve => {
      this.sheetProtection = {
        sheet: true
      };
      if (options && "spinCount" in options) {
        // force spinCount to be integer >= 0
        options.spinCount = Number.isFinite(options.spinCount)
          ? Math.round(Math.max(0, options.spinCount))
          : 100000;
      }
      if (password) {
        this.sheetProtection.algorithmName = "SHA-512";
        this.sheetProtection.saltValue = uint8ArrayToBase64(Encryptor.randomBytes(16));
        this.sheetProtection.spinCount =
          options && "spinCount" in options ? options.spinCount : 100000; // allow user specified spinCount
        this.sheetProtection.hashValue = Encryptor.convertPasswordToHash(
          password,
          "SHA512",
          this.sheetProtection.saltValue,
          this.sheetProtection.spinCount
        );
      }
      if (options) {
        this.sheetProtection = Object.assign(this.sheetProtection, options);
        if (!password && "spinCount" in options) {
          delete this.sheetProtection.spinCount;
        }
      }
      resolve();
    });
  }

  unprotect(): void {
    this.sheetProtection = null;
  }

  // =========================================================================
  // Tables

  /**
   * Add a new table and return a reference to it
   */
  addTable(model: TableProperties): Table {
    const table = new Table(this, model);
    this.tables[model.name] = table;
    return table;
  }

  /**
   * Fetch table by name
   */
  getTable(name: string): Table {
    return this.tables[name];
  }

  /**
   * Delete table by name
   */
  removeTable(name: string): void {
    delete this.tables[name];
  }

  /**
   * Fetch all tables in the worksheet
   */
  getTables(): Table[] {
    return Object.values(this.tables);
  }

  // =========================================================================
  // Pivot Tables
  addPivotTable(model: PivotTableModel): PivotTable {
    const pivotTable = makePivotTable(this, model);

    this.pivotTables.push(pivotTable);
    this.workbook.pivotTables.push(pivotTable);

    return pivotTable;
  }

  // ===========================================================================
  // Conditional Formatting

  /**
   * Add conditional formatting rules
   */
  addConditionalFormatting(cf: ConditionalFormattingOptions): void {
    this.conditionalFormattings.push(cf);
  }

  /**
   * Delete conditional formatting rules
   */
  removeConditionalFormatting(
    filter:
      | number
      | ((
          value: ConditionalFormattingOptions,
          index: number,
          array: ConditionalFormattingOptions[]
        ) => boolean)
  ): void {
    if (typeof filter === "number") {
      this.conditionalFormattings.splice(filter, 1);
    } else if (filter instanceof Function) {
      this.conditionalFormattings = this.conditionalFormattings.filter(filter);
    } else {
      this.conditionalFormattings = [];
    }
  }

  // ===========================================================================
  // Model

  get model(): WorksheetModel {
    const model: WorksheetModel = {
      id: this.id,
      name: this.name,
      dataValidations: this.dataValidations.model,
      properties: this.properties,
      state: this.state,
      pageSetup: this.pageSetup,
      headerFooter: this.headerFooter,
      rowBreaks: this.rowBreaks,
      colBreaks: this.colBreaks,
      views: this.views,
      autoFilter: this.autoFilter,
      media: this._media.map(medium => medium.model),
      sheetProtection: this.sheetProtection,
      tables: Object.values(this.tables).map(table => table.model),
      pivotTables: this.pivotTables,
      conditionalFormattings: this.conditionalFormattings
    };

    // =================================================
    // columns
    model.cols = Column.toModel(this.columns || []);

    // ==========================================================
    // Rows
    const rows: RowModel[] = (model.rows = []);
    const dimensions: Range = (model.dimensions = new Range());
    this._rows.forEach(row => {
      const rowModel = row && row.model;
      if (rowModel) {
        dimensions.expand(rowModel.number, rowModel.min, rowModel.number, rowModel.max);
        rows.push(rowModel);
      }
    });

    // ==========================================================
    // Merges
    model.merges = [];
    Object.values(this._merges).forEach((merge: Range) => {
      model.merges!.push(merge.range);
    });

    return model;
  }

  _parseRows(model: WorksheetModel): void {
    this._rows = [];
    if (model.rows) {
      model.rows.forEach(rowModel => {
        const row = new Row(this, rowModel.number);
        this._rows[row.number - 1] = row;
        row.model = rowModel;
      });
    }
  }

  _parseMergeCells(model: WorksheetModel): void {
    if (model.mergeCells) {
      model.mergeCells.forEach((merge: string) => {
        // Do not merge styles when importing an Excel file
        // since each cell may have different styles intentionally.
        this.mergeCellsWithoutStyle(merge);
      });
    }
  }

  set model(value: WorksheetModel) {
    this.name = value.name;
    this._columns = Column.fromModel(this, value.cols);
    this._parseRows(value);

    this._parseMergeCells(value);
    this.dataValidations = new DataValidations(value.dataValidations);
    this.properties = value.properties;
    this.pageSetup = value.pageSetup;
    this.headerFooter = value.headerFooter;
    this.rowBreaks = value.rowBreaks || [];
    this.colBreaks = value.colBreaks || [];
    this.views = value.views;
    this.autoFilter = value.autoFilter;
    this._media = value.media.map(medium => new Image(this, medium));
    this.sheetProtection = value.sheetProtection;
    this.tables = value.tables.reduce((tables: { [key: string]: Table }, table: TableModel) => {
      const t = new Table(this, table);
      t.model = table;
      tables[table.name] = t;
      return tables;
    }, {});
    this.pivotTables = value.pivotTables;
    this.conditionalFormattings = value.conditionalFormattings;
  }
}

export { Worksheet, type WorksheetModel };
