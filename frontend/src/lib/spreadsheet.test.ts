import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import { parseCsv, readSheetRows, rowsAsObjects } from './spreadsheet';

const asFile = (data: ArrayBuffer | string, name: string) => new File([data], name);

describe('spreadsheet uploads', () => {
  it('reads an .xlsx: numbers, text, dates, formulas, empty cells', async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Units');
    ws.addRow(['flat_number', 'block', 'floor', 'area_sqft', 'since']);
    ws.addRow(['101', 'A', 1, 1200, new Date(Date.UTC(2026, 3, 1))]);
    ws.addRow(['102', '', 1, { formula: 'D2+100', result: 1300 }, '']);
    ws.addRow([]);
    const buf = await wb.xlsx.writeBuffer();
    const rows = await readSheetRows(asFile(buf as ArrayBuffer, 'units.xlsx'));
    expect(rows[1]).toEqual(['101', 'A', 1, 1200, '2026-04-01']);
    expect(rowsAsObjects(rows)).toEqual([
      { flat_number: '101', block: 'A', floor: 1, area_sqft: 1200, since: '2026-04-01' },
      { flat_number: '102', block: '', floor: 1, area_sqft: 1300, since: '' },
    ]);
  });

  it('reads a .csv with quotes, commas and line breaks', async () => {
    const rows = await readSheetRows(asFile('name,phone,note\r\n"Rao, Asha",9876543210,"said ""hi""\nthen left"\n', 'users.csv'));
    expect(rowsAsObjects(rows)).toEqual([{ name: 'Rao, Asha', phone: '9876543210', note: 'said "hi"\nthen left' }]);
    expect(parseCsv('﻿a,b\n1,2')).toEqual([['a', 'b'], ['1', '2']]);
  });

  it('explains that old .xls files must be saved as .xlsx', async () => {
    await expect(readSheetRows(asFile('x', 'old.xls'))).rejects.toThrow(/save it as \.xlsx/);
  });
});
