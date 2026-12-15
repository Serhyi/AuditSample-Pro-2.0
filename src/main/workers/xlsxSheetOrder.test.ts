import { describe, it, expect } from 'vitest';
import * as os from 'os';
import * as fs from 'fs';
import * as path from 'path';
import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import { isFirstTab } from './xlsxSheetOrder';

// A workbook whose first tab holds the data and whose other tabs are empty,
// written with the zip entries in the given order. Excel and other writers do
// not promise sheet1.xml first; a file came in storing sheet2, sheet3, sheet1.
async function makeWorkbook(entryOrder: string[], absoluteTargets = false): Promise<string> {
    const wb = new ExcelJS.Workbook();
    const data = wb.addWorksheet('Лист1');
    data.addRow(['Номер', 'Сума', 'Дата']);
    for (let i = 1; i <= 5; i++) data.addRow([i, i * 100, new Date(Date.UTC(2026, 2, 31))]);
    wb.addWorksheet('Лист2');
    wb.addWorksheet('Лист3');
    const src = await JSZip.loadAsync(await wb.xlsx.writeBuffer());

    const out = new JSZip();
    const names = Object.keys(src.files).filter(n => !src.files[n].dir);
    const ordered = [
        ...names.filter(n => !entryOrder.includes(n) && !n.startsWith('xl/worksheets/sheet')),
        ...entryOrder,
        ...names.filter(n => n.startsWith('xl/worksheets/') && !entryOrder.includes(n)),
    ];
    for (const n of ordered) {
        let content = await src.files[n].async('nodebuffer');
        if (absoluteTargets && n === 'xl/_rels/workbook.xml.rels') {
            content = Buffer.from(content.toString('utf8').replace(/Target="worksheets\//g, 'Target="/xl/worksheets/'));
        }
        out.file(n, content);
    }
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'sheetorder-')), 'book.xlsx');
    fs.writeFileSync(file, await out.generateAsync({ type: 'nodebuffer' }));
    return file;
}

// Mirrors the import worker's loop: rows of the sheet it settles on.
async function importedRows(file: string): Promise<{ name: string | undefined; rows: number }> {
    const reader = new (ExcelJS as any).stream.xlsx.WorkbookReader(file, { worksheets: 'emit', styles: 'drop' });
    let picked: { name: string | undefined; rows: number } = { name: undefined, rows: 0 };
    for await (const ws of reader) {
        const firstTab = isFirstTab(reader, ws);
        if (firstTab === false) continue;
        let rows = 0;
        for await (const row of ws) if (row) rows++;
        picked = { name: ws.name, rows };
        if (firstTab === true || rows > 0) break;
    }
    return picked;
}

describe('streaming import takes the first tab', () => {
    it('when the data sheet is stored last in the zip', async () => {
        const file = await makeWorkbook(['xl/worksheets/sheet2.xml', 'xl/worksheets/sheet3.xml', 'xl/worksheets/sheet1.xml']);
        expect(await importedRows(file)).toEqual({ name: 'Лист1', rows: 6 });
    });

    it('when the zip is in the usual order', async () => {
        const file = await makeWorkbook(['xl/worksheets/sheet1.xml', 'xl/worksheets/sheet2.xml', 'xl/worksheets/sheet3.xml']);
        expect(await importedRows(file)).toEqual({ name: 'Лист1', rows: 6 });
    });

    it('when the rels use absolute part names', async () => {
        const file = await makeWorkbook(['xl/worksheets/sheet2.xml', 'xl/worksheets/sheet3.xml', 'xl/worksheets/sheet1.xml'], true);
        expect((await importedRows(file)).rows).toBe(6);
    });
});
