import { columnName, crc32, toCsv, toXlsx } from './spreadsheet';

/** The files in a stored zip, by name, checking each one's CRC and the central directory. */
function unzip(bytes: Uint8Array): Map<string, string> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const decoder = new TextDecoder();
  const files = new Map<string, string>();
  let at = 0;
  while (view.getUint32(at, true) === 0x04034b50) {
    expect(view.getUint16(at + 8, true)).toBe(0); // stored
    const crc = view.getUint32(at + 14, true);
    const size = view.getUint32(at + 18, true);
    const nameLength = view.getUint16(at + 26, true);
    const name = decoder.decode(bytes.subarray(at + 30, at + 30 + nameLength));
    const data = bytes.subarray(at + 30 + nameLength, at + 30 + nameLength + size);
    expect(crc32(data)).toBe(crc);
    files.set(name, decoder.decode(data));
    at += 30 + nameLength + size;
  }
  // The end record counts the files and points at the central directory, which follows them.
  const end = bytes.length - 22;
  expect(view.getUint32(end, true)).toBe(0x06054b50);
  expect(view.getUint16(end + 10, true)).toBe(files.size);
  expect(view.getUint32(end + 16, true)).toBe(at);
  expect(view.getUint32(at, true)).toBe(0x02014b50);
  return files;
}

function parseXml(text: string): Document {
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  expect(doc.querySelector('parsererror')).toBeNull();
  return doc;
}

describe('toCsv', () => {
  it('writes a byte order mark, commas, CRLF lines and YYYY-MM-DD dates', () => {
    expect(
      toCsv([
        ['Name', 'Year', 'Born'],
        ['Ama', 2020, new Date(1998, 2, 1)],
      ]),
    ).toBe('﻿Name,Year,Born\r\nAma,2020,1998-03-01\r\n');
  });

  it('quotes cells with commas, quotes or line breaks, and leaves empty cells empty', () => {
    expect(toCsv([['Engineer, civil', 'Ama "Serwaa"', 'two\nlines', null]])).toBe(
      '﻿"Engineer, civil","Ama ""Serwaa""","two\nlines",\r\n',
    );
  });

  it('keeps accented names as they are', () => {
    expect(toCsv([['Adjoa Ɛfua', 'Nketiah-Bonsu']])).toBe('﻿Adjoa Ɛfua,Nketiah-Bonsu\r\n');
  });

  it('stops text a member typed from running as a formula', () => {
    expect(toCsv([['=HYPERLINK("x")', '+233', '-1', '@SUM(A1)', 'O’Brien']])).toBe(
      '﻿"\'=HYPERLINK(""x"")",\'+233,\'-1,\'@SUM(A1),O’Brien\r\n',
    );
  });

  it('leaves a number that is not finite or a date that is not valid empty', () => {
    expect(toCsv([[NaN, Infinity, new Date(NaN), 'x']])).toBe('\uFEFF,,,x\r\n');
  });

  it('leaves numbers as numbers', () => {
    expect(toCsv([[-5, 2020]])).toBe('﻿-5,2020\r\n');
  });
});

describe('toXlsx', () => {
  const rows = [
    ['Name', 'Year', 'Born', 'Note'],
    ['Ama & Kofi <3', 2020, new Date(1998, 2, 1), null],
    ['=1+1', 2021, new Date(1900, 2, 1), 'bell\u0007'],
  ];

  it('is a zip of the parts an Excel workbook needs, each well-formed XML', () => {
    const files = unzip(toXlsx(rows, { name: 'Members' }));

    expect([...files.keys()]).toEqual([
      '[Content_Types].xml',
      '_rels/.rels',
      'xl/workbook.xml',
      'xl/_rels/workbook.xml.rels',
      'xl/styles.xml',
      'xl/worksheets/sheet1.xml',
    ]);
    for (const text of files.values()) {
      parseXml(text);
    }
    expect(files.get('xl/workbook.xml')).toContain('<sheet name="Members"');
  });

  it('writes text as inline text, numbers as numbers and dates as Excel days', () => {
    const sheet = parseXml(
      unzip(toXlsx(rows, { name: 'Members' })).get('xl/worksheets/sheet1.xml')!,
    );
    const cell = (ref: string) => sheet.querySelector(`c[r="${ref}"]`);

    // The header bold (style 1).
    expect(cell('A1')?.getAttribute('s')).toBe('1');
    expect(cell('A2')?.getAttribute('t')).toBe('inlineStr');
    expect(cell('A2')?.textContent).toBe('Ama & Kofi <3');
    // Text, so it never runs as a formula.
    expect(cell('A3')?.getAttribute('t')).toBe('inlineStr');
    expect(cell('A3')?.querySelector('f')).toBeNull();
    expect(cell('B2')?.getAttribute('t')).toBeNull();
    expect(cell('B2')?.textContent).toBe('2020');
    // 1 March 1998 is day 35855 in Excel, and 1 March 1900 day 61.
    expect(cell('C2')?.getAttribute('s')).toBe('2');
    expect(cell('C2')?.textContent).toBe('35855');
    expect(cell('C3')?.textContent).toBe('61');
    // An empty cell is left out, and control characters XML cannot hold are dropped.
    expect(cell('D2')).toBeNull();
    expect(cell('D3')?.textContent).toBe('bell');
  });

  it('leaves a number that is not finite or a date that is not valid empty', () => {
    const sheet = unzip(toXlsx([[NaN, new Date(NaN), 'x']], { name: 'Members' })).get(
      'xl/worksheets/sheet1.xml',
    )!;

    expect(sheet).not.toContain('NaN');
    expect(parseXml(sheet).querySelectorAll('c')).toHaveLength(1);
  });

  it('keeps the header row in view and sets the column widths', () => {
    const sheet = unzip(toXlsx(rows, { name: 'Members', widths: [20, 10] })).get(
      'xl/worksheets/sheet1.xml',
    )!;

    expect(sheet).toContain('state="frozen"');
    expect(sheet).toContain('<col min="1" max="1" width="20" customWidth="1"/>');
    expect(sheet).toContain('<col min="2" max="2" width="10" customWidth="1"/>');
  });

  it('makes a sheet name Excel accepts', () => {
    const workbook = unzip(toXlsx(rows, { name: 'Members: 2026/12 [all] and more besides' })).get(
      'xl/workbook.xml',
    )!;

    expect(workbook).toContain('<sheet name="Members  2026 12  all  and more"');
  });

  it('holds 1,000 members', () => {
    const many = [rows[0], ...Array.from({ length: 1000 }, () => rows[1])];
    const sheet = unzip(toXlsx(many, { name: 'Members' })).get('xl/worksheets/sheet1.xml')!;

    expect(parseXml(sheet).querySelectorAll('row')).toHaveLength(1001);
  });
});

describe('columnName', () => {
  it('names columns as Excel does', () => {
    expect([0, 1, 25, 26, 27, 51, 52, 701, 702].map(columnName)).toEqual([
      'A',
      'B',
      'Z',
      'AA',
      'AB',
      'AZ',
      'BA',
      'ZZ',
      'AAA',
    ]);
  });
});

describe('crc32', () => {
  it('gives the standard check value', () => {
    expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926);
  });
});
