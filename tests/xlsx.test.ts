import { describe, expect, it } from 'vitest';
import { excelSerialToIso, readFirstSheet } from '../src/ingest/xlsx.js';
import { buildXlsx, buildZip } from './xlsx-file.js';

const SHEET = 'xl/worksheets/sheet1.xml';

describe('readFirstSheet', () => {
  it('reads shared strings and numbers into rows, deflated or stored', async () => {
    const cells = { B2: 'Permit ID', C2: 'Valuation\n', B3: 'R26-0001 & <B>', C3: '250000.5', A5: 'last' };
    const expected = [[], ['', 'Permit ID', 'Valuation\n'], ['', 'R26-0001 & <B>', '250000.5'], [], ['last']];
    expect(await readFirstSheet(await buildXlsx(cells))).toEqual(expected);
    expect(await readFirstSheet(await buildXlsx(cells, 0))).toEqual(expected);
  });

  it('reads inline, rich, formula, empty and self-closing cells and entities', async () => {
    const sheet = [
      '<sheetData><row r="1">',
      '<c r="A1" t="inlineStr"><is><t>in&#10;line</t></is></c>',
      '<c r="B1" t="s"><v>0</v></c>',
      '<c r="C1" t="str"><f>A1</f><v>&quot;x&apos;&#x41;</v></c>',
      '<c r="D1" s="2"/>',
      '<c r="E1" t="s"><v>1</v></c>',
      '<c r="F1" t="s"><v>2</v></c>',
      '<c r="AA1"></c>',
      '</row></sheetData>',
    ].join('');
    const shared = '<sst><si><r><t>ri</t></r><r><t/></r><r><t>ch</t></r><rPh><t>skip</t></rPh></si><si/><si><t>after</t></si></sst>';
    const bytes = await buildZip({ [SHEET]: sheet, 'xl/sharedStrings.xml': shared });
    const [row] = await readFirstSheet(bytes);
    expect(row.slice(0, 6)).toEqual(['in\nline', 'rich', `"x'A`, '', '', 'after']);
    expect(row).toHaveLength(27);
    expect(row[26]).toBe('');
  });

  it('reads a sheet with no shared strings part', async () => {
    expect(await readFirstSheet(await buildZip({ [SHEET]: '<c r="A1"><v>7</v></c>' }))).toEqual([['7']]);
  });

  it('fails clearly on files it cannot read', async () => {
    await expect(readFirstSheet(new TextEncoder().encode('<html>not a zip</html>'))).rejects.toThrow(
      'xlsx: not a zip file (no end of central directory)',
    );
    await expect(readFirstSheet(await buildZip({ 'xl/workbook.xml': '<workbook/>' }))).rejects.toThrow('xlsx: no xl/worksheets/sheet1.xml');
    await expect(readFirstSheet(await buildZip({ [SHEET]: '<c t="s"><v>0</v></c>' }))).rejects.toThrow(
      'xlsx: a cell has no r="A1" reference',
    );
    await expect(
      readFirstSheet(await buildZip({ [SHEET]: '<c r="A1" t="s"><v>3</v></c>', 'xl/sharedStrings.xml': '<sst/>' })),
    ).rejects.toThrow('xlsx: cell points to missing shared string 3');
  });

  it('fails clearly on a broken or unsupported zip', async () => {
    const good = await buildZip({ [SHEET]: '<c r="A1"><v>1</v></c>' }, 0);
    const view = (bytes: Uint8Array) => new DataView(bytes.buffer);
    const centralAt = (bytes: Uint8Array) => view(bytes).getUint32(bytes.length - 6, true);

    const badCentral = good.slice();
    view(badCentral).setUint32(centralAt(badCentral), 0, true);
    await expect(readFirstSheet(badCentral)).rejects.toThrow('xlsx: broken zip central directory');

    const badLocal = good.slice();
    view(badLocal).setUint32(0, 0, true);
    await expect(readFirstSheet(badLocal)).rejects.toThrow(`xlsx: broken zip entry ${SHEET}`);

    const otherMethod = good.slice();
    view(otherMethod).setUint16(centralAt(otherMethod) + 10, 12, true);
    await expect(readFirstSheet(otherMethod)).rejects.toThrow(`xlsx: ${SHEET} uses zip method 12; only stored and deflate are read`);
  });
});

describe('excelSerialToIso', () => {
  it('converts serial days in the 1900 system', () => {
    expect(excelSerialToIso(46266)).toBe('2026-09-01');
    expect(excelSerialToIso(43108.75)).toBe('2018-01-08');
    expect(excelSerialToIso(1)).toBe('1899-12-31');
  });
});
