interface StreamObject {
  dict?: string;
  data: string;
  deflate?: boolean;
  lengthRef?: number;
  crlf?: boolean;
}

type PdfObjects = Record<number, string | StreamObject>;

// One byte per char, so octal escapes and binary stream data keep their exact bytes.
export function latin1(text: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(text, (c) => c.charCodeAt(0));
}

async function deflate(text: string): Promise<Uint8Array> {
  const stream = new Blob([latin1(text)]).stream().pipeThrough(new CompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function streamBytes(num: number, object: StreamObject): Promise<Uint8Array[]> {
  const data = object.deflate ? await deflate(object.data) : latin1(object.data);
  const length = object.lengthRef === undefined ? `${data.length}` : `${object.lengthRef} 0 R`;
  const filter = object.deflate && !object.dict?.includes('/Filter') ? ' /Filter /FlateDecode' : '';
  const head = `${num} 0 obj\n<< ${object.dict ?? ''} /Length ${length}${filter} >>\nstream${object.crlf ? '\r\n' : '\n'}`;
  return [latin1(head), data, latin1('\nendstream\nendobj\n')];
}

export async function buildPdf(objects: PdfObjects, prefix = ''): Promise<Uint8Array<ArrayBuffer>> {
  const parts: Uint8Array[] = [latin1(`%PDF-1.7\n${prefix}`)];
  for (const [num, object] of Object.entries(objects)) {
    if (typeof object === 'string') parts.push(latin1(`${num} 0 obj\n${object}\nendobj\n`));
    else parts.push(...(await streamBytes(Number(num), object)));
  }
  parts.push(latin1('trailer\n<< /Root 1 0 R >>\n%%EOF\n'));
  const out = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

// An /ObjStm holding the given objects, deflated.
export function objectStream(objects: Record<number, string>): StreamObject {
  const entries = Object.entries(objects);
  let offset = 0;
  const pairs: string[] = [];
  for (const [num, body] of entries) {
    pairs.push(`${num} ${offset}`);
    offset += body.length + 1;
  }
  const header = `${pairs.join(' ')}\n`;
  return {
    dict: `/Type /ObjStm /N ${entries.length} /First ${header.length}`,
    data: header + entries.map(([, body]) => `${body}\n`).join(''),
    deflate: true,
  };
}

// Text placed at [x, y], one array per page, in an 8-point font (or the given size) whose every glyph is half an em
// (4 points at 8 points) wide.
export type PlacedText = [number, number, string, number?];
export const GLYPH_WIDTH = 4;

export function placedPdf(pages: PlacedText[][]): Promise<Uint8Array<ArrayBuffer>> {
  const objects: PdfObjects = {
    1: '<< /Type /Catalog /Pages 2 0 R >>',
    2: `<< /Type /Pages /Kids [${pages.map((_, n) => `${10 + n * 2} 0 R`).join(' ')}] /Resources << /Font << /F1 3 0 R >> >> >>`,
    3: `<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding /FirstChar 32 /Widths [${Array(95).fill(500).join(' ')}] >>`,
  };
  pages.forEach((texts, n) => {
    const shown = texts.map(
      ([x, y, text, size = 8]) => `BT /F1 ${size} Tf 1 0 0 1 ${x} ${y} Tm (${text.replace(/[\\()]/g, '\\$&')}) Tj ET`,
    );
    objects[10 + n * 2] = `<< /Type /Page /Parent 2 0 R /Contents ${11 + n * 2} 0 R >>`;
    objects[11 + n * 2] = { data: shown.join('\n'), deflate: true };
  });
  return buildPdf(objects);
}

// Report pages as lines of [x, text] cells, drawn top down 10 points apart, the way report generators place each cell.
export type ReportPage = [number, string][][];

export function reportPdf(pages: ReportPage[]): Promise<Uint8Array<ArrayBuffer>> {
  return placedPdf(pages.map((lines) => lines.flatMap((line, row) => line.map(([x, text]): PlacedText => [x, 560 - row * 10, text]))));
}

// A one-page PDF showing `content` with Helvetica as /F1, plus any extra objects (numbered from 10).
export function onePage(content: string, extra: PdfObjects = {}, resources = '/Font << /F1 4 0 R >>'): Promise<Uint8Array<ArrayBuffer>> {
  return buildPdf({
    1: '<< /Type /Catalog /Pages 2 0 R >>',
    2: '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    3: `<< /Type /Page /Parent 2 0 R /Resources << ${resources} >> /Contents 5 0 R >>`,
    4: '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
    5: { data: content, deflate: true },
    ...extra,
  });
}
