import { isoDate } from './dates';

// Writes a table to a CSV or Excel file in the browser, for the member export (FR-3.6, NKB-404).
// Written here rather than taken from a library: an export needs only a header row and plain
// cells, and an Excel file is a zip of a few short XML files, which costs about as much code as
// the setup of a library would and adds nothing to the app's download.

/**
 * A cell: text, a number, or a date (a day, without the time). Null leaves it empty, as does a
 * number that is not finite or a date that is not valid, rather than write NaN into the file.
 */
export type Cell = string | number | Date | null;

/** The CSV file's type, for a Blob or a download. */
export const CSV_TYPE = 'text/csv;charset=utf-8';

/** The Excel file's type, for a Blob or a download. */
export const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/**
 * The rows as CSV (RFC 4180): commas between cells, quotes where needed, lines ending CRLF, and a
 * byte order mark first so Excel reads accented names as UTF-8. Dates are written YYYY-MM-DD,
 * which Excel and Google Sheets read as dates.
 *
 * Text a spreadsheet would take as a formula (starting =, +, -, @, a tab or a return) gets an
 * apostrophe in front, so a name a member typed cannot run as a formula when the file is opened.
 */
export function toCsv(rows: readonly (readonly Cell[])[]): string {
  return '﻿' + rows.map((row) => row.map(csvCell).join(',')).join('\r\n') + '\r\n';
}

/** The cell, or null for an empty one. */
function usable(cell: Cell): Cell {
  if (typeof cell === 'number') {
    return Number.isFinite(cell) ? cell : null;
  }
  if (cell instanceof Date) {
    return Number.isNaN(cell.getTime()) ? null : cell;
  }
  return cell === '' ? null : cell;
}

function csvCell(value: Cell): string {
  const cell = usable(value);
  let text = cell === null ? '' : cell instanceof Date ? isoDate(cell) : String(cell);
  if (typeof cell === 'string' && /^[=+\-@\t\r]/.test(text)) {
    text = `'${text}`;
  }
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** A sheet's look: the width of each column, in characters. */
export interface SheetOptions {
  name: string;
  widths?: readonly number[];
}

/**
 * The rows as an Excel workbook (.xlsx) with one sheet: the first row bold and kept in view while
 * scrolling, numbers as numbers, dates as dates shown YYYY-MM-DD, and text as text, never read as
 * a formula. The zip is stored without compression, which every spreadsheet opens: 1,000 members
 * make a file of a few hundred kilobytes.
 */
export function toXlsx(
  rows: readonly (readonly Cell[])[],
  options: SheetOptions,
): Uint8Array<ArrayBuffer> {
  const sheet = sheetXml(rows, options.widths ?? []);
  return zip([
    ['[Content_Types].xml', CONTENT_TYPES],
    ['_rels/.rels', ROOT_RELS],
    ['xl/workbook.xml', workbookXml(options.name)],
    ['xl/_rels/workbook.xml.rels', WORKBOOK_RELS],
    ['xl/styles.xml', STYLES],
    ['xl/worksheets/sheet1.xml', sheet],
  ]);
}

const XML_HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const MAIN_NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const REL_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PACKAGE_REL_NS = 'http://schemas.openxmlformats.org/package/2006/relationships';

const CONTENT_TYPES =
  XML_HEAD +
  '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
  '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
  '<Default Extension="xml" ContentType="application/xml"/>' +
  '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
  '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
  '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
  '</Types>';

const ROOT_RELS =
  XML_HEAD +
  `<Relationships xmlns="${PACKAGE_REL_NS}">` +
  `<Relationship Id="rId1" Type="${REL_NS}/officeDocument" Target="xl/workbook.xml"/>` +
  '</Relationships>';

const WORKBOOK_RELS =
  XML_HEAD +
  `<Relationships xmlns="${PACKAGE_REL_NS}">` +
  `<Relationship Id="rId1" Type="${REL_NS}/worksheet" Target="worksheets/sheet1.xml"/>` +
  `<Relationship Id="rId2" Type="${REL_NS}/styles" Target="styles.xml"/>` +
  '</Relationships>';

// Style 0 plain, 1 bold for the header, 2 a date shown YYYY-MM-DD (number format 164).
const STYLES =
  XML_HEAD +
  `<styleSheet xmlns="${MAIN_NS}">` +
  '<numFmts count="1"><numFmt numFmtId="164" formatCode="yyyy\\-mm\\-dd"/></numFmts>' +
  '<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font>' +
  '<font><b/><sz val="11"/><name val="Calibri"/></font></fonts>' +
  '<fills count="2"><fill><patternFill patternType="none"/></fill>' +
  '<fill><patternFill patternType="gray125"/></fill></fills>' +
  '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
  '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
  '<cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
  '<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>' +
  '<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs>' +
  '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>' +
  '</styleSheet>';

function workbookXml(name: string): string {
  // Excel allows 31 characters in a sheet name, and none of []:*?/\.
  const sheetName = name.replace(/[[\]:*?/\\]/g, ' ').slice(0, 31) || 'Sheet1';
  return (
    XML_HEAD +
    `<workbook xmlns="${MAIN_NS}" xmlns:r="${REL_NS}">` +
    `<sheets><sheet name="${escapeXml(sheetName)}" sheetId="1" r:id="rId1"/></sheets>` +
    '</workbook>'
  );
}

function sheetXml(rows: readonly (readonly Cell[])[], widths: readonly number[]): string {
  const cols = widths.length
    ? '<cols>' +
      widths
        .map((width, i) => `<col min="${i + 1}" max="${i + 1}" width="${width}" customWidth="1"/>`)
        .join('') +
      '</cols>'
    : '';
  const body = rows
    .map(
      (row, r) =>
        `<row r="${r + 1}">` +
        row.map((cell, c) => cellXml(cell, `${columnName(c)}${r + 1}`, r === 0)).join('') +
        '</row>',
    )
    .join('');
  return (
    XML_HEAD +
    `<worksheet xmlns="${MAIN_NS}">` +
    // The header row stays in view while scrolling.
    '<sheetViews><sheetView workbookViewId="0">' +
    '<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>' +
    '</sheetView></sheetViews>' +
    cols +
    `<sheetData>${body}</sheetData>` +
    '</worksheet>'
  );
}

function cellXml(value: Cell, ref: string, header: boolean): string {
  const style = header ? ' s="1"' : '';
  const cell = usable(value);
  if (cell === null) {
    return '';
  }
  if (typeof cell === 'number') {
    return `<c r="${ref}"${style}><v>${cell}</v></c>`;
  }
  if (cell instanceof Date) {
    return `<c r="${ref}" s="2"><v>${excelDay(cell)}</v></c>`;
  }
  // Inline text, which a spreadsheet never takes as a formula.
  return `<c r="${ref}"${style} t="inlineStr"><is><t xml:space="preserve">${escapeXml(cell)}</t></is></c>`;
}

/** A, B, … Z, AA, AB, … for the column with this index from 0. */
export function columnName(index: number): string {
  let name = '';
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) {
    name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
  }
  return name;
}

/** Escapes text for XML, dropping the control characters XML 1.0 does not allow. */
function escapeXml(text: string): string {
  return (
    text
      // eslint-disable-next-line no-control-regex
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g, '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
  );
}

/** The day as Excel counts days: 1 is 1 January 1900, with Excel's 29 February 1900 counted. */
function excelDay(date: Date): number {
  const day = Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
  return Math.round((day - Date.UTC(1899, 11, 30)) / 86_400_000);
}

// A zip archive with its files stored as they are (method 0), as the Excel format allows.

const encoder = new TextEncoder();

function zip(files: readonly (readonly [string, string])[]): Uint8Array<ArrayBuffer> {
  const parts: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const [name, text] of files) {
    const nameBytes = encoder.encode(name);
    const data = encoder.encode(text);
    const crc = crc32(data);
    // 0x0800: names in UTF-8. Time 0 and date 0x21: 1 January 1980, as the time does not matter.
    const common = (view: DataView, at: number) => {
      view.setUint16(at, 20, true); // version needed: 2.0
      view.setUint16(at + 2, 0x0800, true);
      view.setUint16(at + 4, 0, true); // stored
      view.setUint16(at + 6, 0, true);
      view.setUint16(at + 8, 0x21, true);
      view.setUint32(at + 10, crc, true);
      view.setUint32(at + 14, data.length, true);
      view.setUint32(at + 18, data.length, true);
      view.setUint16(at + 22, nameBytes.length, true);
    };

    const local = new Uint8Array(30 + nameBytes.length);
    const localView = new DataView(local.buffer);
    localView.setUint32(0, 0x04034b50, true);
    common(localView, 4);
    local.set(nameBytes, 30);

    const entry = new Uint8Array(46 + nameBytes.length);
    const entryView = new DataView(entry.buffer);
    entryView.setUint32(0, 0x02014b50, true);
    entryView.setUint16(4, 20, true); // made by: 2.0
    common(entryView, 6);
    entryView.setUint32(42, offset, true);
    entry.set(nameBytes, 46);

    parts.push(local, data);
    central.push(entry);
    offset += local.length + data.length;
  }
  const centralSize = central.reduce((size, entry) => size + entry.length, 0);
  const end = new Uint8Array(22);
  const endView = new DataView(end.buffer);
  endView.setUint32(0, 0x06054b50, true);
  endView.setUint16(8, files.length, true);
  endView.setUint16(10, files.length, true);
  endView.setUint32(12, centralSize, true);
  endView.setUint32(16, offset, true);

  const all = [...parts, ...central, end];
  const out = new Uint8Array(all.reduce((size, part) => size + part.length, 0));
  let at = 0;
  for (const part of all) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

let crcTable: Uint32Array | null = null;

export function crc32(data: Uint8Array): number {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) {
        c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      }
      crcTable[n] = c >>> 0;
    }
  }
  let crc = 0xffffffff;
  for (const byte of data) {
    crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}
