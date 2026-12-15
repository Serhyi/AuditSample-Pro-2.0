// The streaming xlsx reader emits worksheets in zip-entry order, which is not
// necessarily the tab order: a file may store sheet2.xml before sheet1.xml.
// The preview (full reader, workbook.worksheets[0]) shows the first tab, so the
// import must take that same tab, or the column mapping the user confirmed is
// applied to a different sheet - typically an empty one, giving 0 rows.

interface SheetModel { id: number | string; name?: string; rId?: string }
interface RelModel { Id: string; Target: string }

// Workbook-relative path of a worksheet part: writers use either
// "worksheets/sheet1.xml" or the absolute "/xl/worksheets/sheet1.xml".
const normalizeTarget = (target: string): string => target.replace(/^\/?xl\//, '').replace(/^\//, '');

/**
 * Whether an emitted worksheet is the workbook's first tab.
 * Returns undefined when the reader has not seen enough of the package to tell
 * (workbook.xml or its rels not parsed yet); the caller then falls back to
 * taking the first sheet that holds data.
 */
export function isFirstTab(reader: any, worksheet: any): boolean | undefined {
    const first: SheetModel | undefined = reader?.model?.sheets?.[0];
    if (!first) return undefined;

    // ExcelJS resolved this sheet through the rels: id is now the sheetId.
    if (worksheet.name !== undefined) return String(worksheet.id) === String(first.id);

    // Unresolved: id is still the N of sheetN.xml. Resolve the first tab's file.
    const rels: RelModel[] | undefined = reader?.workbookRels;
    const rel = rels?.find(r => r.Id === first.rId);
    if (!rel) return undefined;
    return normalizeTarget(rel.Target) === `worksheets/sheet${worksheet.id}.xml`;
}
