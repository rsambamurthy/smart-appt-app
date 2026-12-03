/**
 * Reading an uploaded spreadsheet in the browser: .xlsx through exceljs (the Integrata Standard's Excel library — never
 * the `xlsx` package, which has unfixed security advisories) and .csv with a small parser. One place for every upload
 * screen (users, flats, chart of accounts). exceljs is loaded only when a file is read.
 */
export type Cell = string | number | boolean;

/** The first sheet as rows of plain cell values ('' for an empty cell). */
export async function readSheetRows(file: File): Promise<Cell[][]> {
  const name = file.name.toLowerCase();
  if (name.endsWith('.csv')) return parseCsv(await file.text());
  if (name.endsWith('.xls')) throw new Error('Old .xls files cannot be read. Open it in Excel and save it as .xlsx, then upload that.');
  const { default: ExcelJS } = await import('exceljs');
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(await file.arrayBuffer());
  const ws = wb.worksheets[0];
  if (!ws) return [];
  const rows: Cell[][] = [];
  const width = ws.columnCount;
  ws.eachRow({ includeEmpty: true }, (row, rowNumber) => {
    const cells: Cell[] = [];
    for (let c = 1; c <= width; c++) cells.push(plain(row.getCell(c).value));
    rows[rowNumber - 1] = cells;
  });
  for (let i = 0; i < rows.length; i++) rows[i] ??= Array(width).fill('');
  // Trailing empty rows are not data.
  while (rows.length && rows[rows.length - 1].every((c) => c === '')) rows.pop();
  return rows;
}

/** Rows as objects keyed by the header row (the first row by default); empty rows are skipped. */
export function rowsAsObjects(rows: Cell[][], headerRow = 0): Record<string, Cell>[] {
  const header = (rows[headerRow] ?? []).map((h) => String(h).trim());
  return rows.slice(headerRow + 1)
    .filter((r) => r.some((c) => c !== ''))
    .map((r) => Object.fromEntries(header.map((h, i) => [h, r[i] ?? ''] as const).filter(([h]) => h)));
}

function plain(v: unknown): Cell {
  if (v === null || v === undefined) return '';
  if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') return v;
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  const o = v as { richText?: { text: string }[]; result?: unknown; text?: string; error?: string };
  if (o.richText) return o.richText.map((t) => t.text).join('');
  if ('result' in o) return plain(o.result);
  if (typeof o.text === 'string') return o.text;
  return '';
}

/** RFC 4180 CSV: quoted fields, doubled quotes, commas and line breaks inside quotes. */
export function parseCsv(text: string): Cell[][] {
  const rows: Cell[][] = [];
  let row: Cell[] = [], field = '', quoted = false;
  const s = text.replace(/^﻿/, '');
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (quoted) {
      if (ch === '"' && s[i + 1] === '"') { field += '"'; i++; }
      else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { row.push(field); field = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && s[i + 1] === '\n') i++;
      row.push(field); rows.push(row); row = []; field = '';
    } else field += ch;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  while (rows.length && rows[rows.length - 1].every((c) => c === '')) rows.pop();
  return rows;
}
