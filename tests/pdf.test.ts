import { describe, expect, it } from 'vitest';
import { readPdfText, type TextItem, textLines } from '../src/ingest/pdf.js';
import { buildPdf, latin1, objectStream, onePage } from './pdf-file.js';

const at = (page: number, x: number, y: number, text: string): TextItem => ({ page, x, y, text });

const CMAP = [
  '/CIDInit /ProcSet findresource begin 12 dict begin begincmap',
  '/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def',
  '1 begincodespacerange <0000> <FFFF> endcodespacerange',
  '2 beginbfchar <0001> <0041> <0002> <00E9> endbfchar',
  '2 beginbfrange <0010> <0012> <0061> <0020> <0021> [<0058> /skipped] endbfrange',
  'endcmap',
].join('\n');

describe('readPdfText', () => {
  it('places WinAnsi text through text, line and graphics state, forms and inline images', async () => {
    const page1 = [
      '% a comment',
      'q 1 0 0 1 10 20 cm',
      'BT /F1 9 Tf 100 700 Td (Permit \\(A\\) caf\\351 \\2021 (x)) Tj ET',
      'Q',
      'BT /F1 9 Tf 12 TL 1 0 0 1 50 600 Tm [(Big) -300 (Gap) -100 (Small)] TJ T* (next) Tj (quote) \' 1 2 (dq) " 5 -10 TD (td) Tj T* (after) Tj ET',
    ].join('\n');
    const page1b =
      'Q q 2 0 0 2 0 0 cm /X1 Do /X2 Do /Im Do /Nope Do Q BI /W 1 /H 1 ID ab EIx\x00 EI\nBT /F1 9 Tf (img) Tj ET { } true false null >> pop';
    const pdf = await buildPdf(
      {
        1: '<< /Type /Catalog /Pages 2 0 R >>',
        2: '<< /Type /Pages /Kids [3 0 R 6 0 R] /Count 2 /Resources << /Font << /F1 4 0 R >> /XObject << /X1 7 0 R /X2 10 0 R /Im 8 0 R >> >> >>',
        3: '<< /Type /Page /Parent 2 0 R /Contents [5 0 R 9 0 R] >>',
        4: '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
        5: { data: page1, deflate: true },
        6: '<< /Type /Page /Parent 2 0 R /Resources << /Font << /F#33 11 0 R >> >> /Contents 12 0 R >>',
        7: {
          dict: '/Subtype /Form /Matrix [1 0 0 1 3 4] /Resources << /Font << /F2 4 0 R >> >>',
          data: 'BT /F2 10 Tf 1 1 Td (form) Tj ET',
          crlf: true,
        },
        8: { dict: '/Subtype /Image /Width 1 /Height 1', data: 'x' },
        9: { data: page1b, lengthRef: 15 },
        10: { dict: '/Subtype /Form', data: 'BT /F1 9 Tf (plain form) Tj ET', deflate: true },
        12: { dict: '/Filter [/FlateDecode]', data: 'BT /F3 8 Tf 10 10 Td <000100020010001100120020002100FF> Tj ET', deflate: true },
        13: objectStream({ 11: '<< /Type /Font /Subtype /Type0 /ToUnicode 14 0 R >>', 1: 'null' }),
        14: { data: CMAP, deflate: true },
        15: `${page1b.length}`,
        16: 'endobj',
      },
      `%${'x'.repeat(9000)}\n`,
    );
    expect(await readPdfText(pdf)).toEqual([
      at(1, 110, 720, 'Permit (A) café ‚1 (x)'),
      at(1, 50, 600, 'Big GapSmall'),
      at(1, 50, 588, 'next'),
      at(1, 50, 576, 'quote'),
      at(1, 50, 564, 'dq'),
      at(1, 55, 554, 'td'),
      at(1, 55, 544, 'after'),
      at(1, 8, 10, 'form'),
      at(1, 0, 0, 'plain form'),
      at(1, 0, 0, 'img'),
      at(2, 10, 10, 'AéabcX��'),
    ]);
  });

  it('decodes ToUnicode maps by font kind and reads string escapes', async () => {
    const simpleMap = 'begincmap 1 beginbfchar <41> <005A> endbfchar endcmap';
    const wideMap = '0 begincodespacerange endcodespacerange 1 beginbfchar <0001> <0051> endbfchar';
    const content = [
      'BT /F4 9 Tf (AB) Tj /F5 9 Tf <0001> Tj /F4 9 Tf (A) Tj',
      '/F1 9 Tf (a\\nb\\rc\\td\\be\\ff\\\\g\\qh\\',
      'i\\\r\nj\\\rk(l)m) Tj <41 4> Tj ET',
    ].join('\n');
    const extra = {
      10: '<< /Subtype /TrueType /ToUnicode 12 0 R >>',
      11: '<< /Subtype /Type0 /ToUnicode 13 0 R >>',
      12: { data: simpleMap },
      13: { data: wideMap },
    };
    const items = await readPdfText(await onePage(content, extra, '/Font << /F1 4 0 R /F4 10 0 R /F5 11 0 R >>'));
    expect(items.map((item) => item.text)).toEqual(['ZB', 'Q', 'Z', 'a\nb\rc\td\be\ff\\gqhijk(l)m', 'A@']);
  });

  it('reads an empty page tree and a page with no contents', async () => {
    const empty = await buildPdf({ 1: '<< /Type /Catalog /Pages 2 0 R >>', 2: '<< /Type /Pages >>' });
    expect(await readPdfText(empty)).toEqual([]);
    const blank = await buildPdf({ 1: '<< /Type /Catalog /Pages 2 0 R >>', 2: '<< /Type /Pages /Kids [3 0 R] >>', 3: '<< /Type /Page >>' });
    expect(await readPdfText(blank)).toEqual([]);
  });

  it('fails clearly on files and structures it cannot read', async () => {
    await expect(readPdfText(latin1('<html>no</html>'))).rejects.toThrow('pdf: not a PDF file');
    await expect(readPdfText(await buildPdf({ 1: '<< /Type /Pages >>' }))).rejects.toThrow('pdf: no document catalog');
    await expect(readPdfText(await buildPdf({ 1: '<< /Type /Catalog /Pages 9 0 R >>' }))).rejects.toThrow('pdf: broken page tree');
    const loop = { 1: '<< /Type /Catalog /Pages 2 0 R >>', 2: '<< /Type /Pages /Kids [2 0 R] >>' };
    await expect(readPdfText(await buildPdf(loop))).rejects.toThrow('pdf: broken page tree');
    await expect(readPdfText(latin1('%PDF-1.7\n1 0 obj\n<< >>\nstream\rabc'))).rejects.toThrow('pdf: object 1 has no endstream');
    const pages = '<< /Type /Catalog /Pages 2 0 R >>';
    const notStream = { 1: pages, 2: '<< /Type /Pages /Kids [3 0 R] >>', 3: '<< /Type /Page /Contents [4] >>' };
    await expect(readPdfText(await buildPdf(notStream))).rejects.toThrow('pdf: expected a stream reference');
    const dictOnly = { ...notStream, 3: '<< /Type /Page /Contents 1 0 R >>' };
    await expect(readPdfText(await buildPdf(dictOnly))).rejects.toThrow('pdf: expected a stream reference');
    const hex = { ...notStream, 3: '<< /Type /Page /Contents 4 0 R >>', 4: { dict: '/Filter /ASCIIHexDecode', data: '41>' } };
    await expect(readPdfText(await buildPdf(hex))).rejects.toThrow('pdf: stream filter ASCIIHexDecode is not supported');
    const brokenObjStm = { 1: pages, 2: '<< /Type /Pages >>', 3: { dict: '/Type /ObjStm /N 1 /First 4', data: '7 0\n', deflate: true } };
    await expect(readPdfText(await buildPdf(brokenObjStm))).rejects.toThrow('pdf: object stream 3 is broken');
  });

  it('fails clearly on content it cannot read', async () => {
    const cases: [string, string][] = [
      ['(no font) Tj', 'pdf: page 1 shows text before choosing a font'],
      ['/F9 9 Tf', 'pdf: page 1 uses missing font F9'],
      ['/F2 9 Tf', 'pdf: font F2 has no ToUnicode map'],
      ['/F3 9 Tf', 'pdf: broken bfrange in ToUnicode map'],
      ['(open', 'pdf: unterminated string'],
      ['<4142', 'pdf: unterminated hex string'],
      ['[(a)', 'pdf: missing ]'],
      ['[(a) foo] TJ', 'pdf: unexpected foo inside an array'],
      ['<< /A foo >> BDC', 'pdf: unexpected foo inside a dictionary'],
      ['<< 1 2 >> BDC', 'pdf: a dictionary key is not a name'],
      ['BI /W 1 ID abc', 'pdf: page 1 has a broken inline image'],
      ['BI /W 1 /IDX 2 EI', 'pdf: page 1 has a broken inline image'],
      ['/F4 9 Tf', 'pdf: bfrange in ToUnicode map is too large'],
      ['/X Do', 'pdf: page 1 has a form XObject that draws itself'],
    ];
    const extra = {
      10: '<< /Subtype /Type0 >>',
      11: '<< /Subtype /Type1 /ToUnicode 12 0 R >>',
      12: { data: '1 beginbfrange <01> <02> /name endbfrange' },
      13: '<< /Subtype /Type0 /ToUnicode 14 0 R >>',
      14: { data: '1 beginbfrange <0000> <FFFF> <0000> endbfrange' },
      15: { dict: '/Subtype /Form /Resources << /XObject << /X 15 0 R >> >>', data: '/X Do' },
    };
    const resources = '/Font << /F1 4 0 R /F2 10 0 R /F3 11 0 R /F4 13 0 R /F9 99 0 R >> /XObject << /X 15 0 R >>';
    for (const [content, message] of cases) {
      await expect(readPdfText(await onePage(content, extra, resources))).rejects.toThrow(message);
    }
    const bare = await buildPdf({
      1: '<< /Type /Catalog /Pages 2 0 R >>',
      2: '<< /Type /Pages /Kids [3 0 R] >>',
      3: '<< /Type /Page /Contents 4 0 R >>',
      4: { data: '<< /A >> BDC /F1 9 Tf' },
    });
    await expect(readPdfText(bare)).rejects.toThrow('pdf: page 1 uses missing font F1');
  });
});

describe('textLines', () => {
  it('groups items into lines by page and y, left to right', () => {
    const items = [
      at(1, 70, 700, 'e'),
      at(1, 50, 700, 'b'),
      at(2, 10, 700, 'p2'),
      at(1, 10, 701.5, 'a'),
      at(1, 10, 690, 'c'),
      at(1, 30, 697, 'd'),
    ];
    expect(textLines(items)).toEqual([
      {
        page: 1,
        y: 701.5,
        cells: [
          { x: 10, text: 'a' },
          { x: 50, text: 'b' },
          { x: 70, text: 'e' },
        ],
      },
      { page: 1, y: 697, cells: [{ x: 30, text: 'd' }] },
      { page: 1, y: 690, cells: [{ x: 10, text: 'c' }] },
      { page: 2, y: 700, cells: [{ x: 10, text: 'p2' }] },
    ]);
    expect(textLines(items, 5)[0].cells.map((cell) => cell.text)).toEqual(['a', 'd', 'b', 'e']);
  });
});
