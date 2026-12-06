class Ref {
  constructor(readonly num: number) {}
}

// Bytes of a PDF string, one char per byte (0-255).
class PdfString {
  constructor(readonly bytes: string) {}
}

class Op {
  constructor(readonly name: string) {}
}

type PdfValue = number | boolean | null | string | PdfString | Ref | PdfValue[] | Map<string, PdfValue>;
type Item = PdfValue | Op;

export interface TextItem {
  page: number;
  x: number;
  y: number;
  text: string;
}

export interface TextLine {
  page: number;
  y: number;
  cells: { x: number; text: string }[];
}

const CLOSE_ARRAY = new Op(']');
const CLOSE_DICT = new Op('>>');
const WHITESPACE = '\0\t\n\f\r ';
const DELIMITERS = '()<>[]{}/%';
const NUMBER = /^[+-]?(\d+\.?\d*|\.\d+)$/;
const ESCAPES: Record<string, string> = { n: '\n', r: '\r', t: '\t', b: '\b', f: '\f', '(': '(', ')': ')', '\\': '\\' };
// Windows-1252 bytes 0x80-0x9F; the rest of WinAnsi matches Latin-1.
const WIN_ANSI_HIGH = '€�‚ƒ„…†‡ˆ‰Š‹Œ�Ž��‘’“”•–—˜™š›œ�žŸ';

class Lexer {
  constructor(
    readonly s: string,
    public i = 0,
  ) {}

  skipSpace(): void {
    const { s } = this;
    while (this.i < s.length) {
      const c = s[this.i];
      if (WHITESPACE.includes(c)) this.i++;
      else if (c === '%') while (this.i < s.length && s[this.i] !== '\n' && s[this.i] !== '\r') this.i++;
      else return;
    }
  }
}

function bytesToString(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 8192) out += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return out;
}

function readLiteral(lx: Lexer): PdfString {
  const { s } = lx;
  let depth = 1;
  let out = '';
  lx.i++;
  while (lx.i < s.length) {
    const c = s[lx.i++];
    if (c === '\\') {
      const next = s[lx.i++];
      const octal = /^[0-7]{1,3}/.exec(s.slice(lx.i - 1, lx.i + 2));
      if (octal) {
        out += String.fromCharCode(Number.parseInt(octal[0], 8) & 0xff);
        lx.i += octal[0].length - 1;
      } else if (next === '\r') {
        if (s[lx.i] === '\n') lx.i++;
      } else if (next !== '\n') out += ESCAPES[next] ?? next;
    } else if (c === '(') {
      depth++;
      out += c;
    } else if (c === ')') {
      if (--depth === 0) return new PdfString(out);
      out += c;
    } else out += c;
  }
  throw new Error('pdf: unterminated string');
}

function readHex(lx: Lexer): PdfString {
  const end = lx.s.indexOf('>', lx.i);
  if (end < 0) throw new Error('pdf: unterminated hex string');
  const hex = lx.s.slice(lx.i + 1, end).replace(/\s+/g, '');
  lx.i = end + 1;
  const padded = hex.length % 2 ? `${hex}0` : hex;
  let out = '';
  for (let i = 0; i < padded.length; i += 2) out += String.fromCharCode(Number.parseInt(padded.slice(i, i + 2), 16));
  return new PdfString(out);
}

function readToken(lx: Lexer): string {
  const start = lx.i;
  while (lx.i < lx.s.length && !WHITESPACE.includes(lx.s[lx.i]) && !DELIMITERS.includes(lx.s[lx.i])) lx.i++;
  return lx.s.slice(start, lx.i);
}

function readName(lx: Lexer): string {
  lx.i++;
  return readToken(lx).replace(/#([0-9a-fA-F]{2})/g, (_, hex: string) => String.fromCharCode(Number.parseInt(hex, 16)));
}

function readSequence(lx: Lexer, close: Op): PdfValue[] {
  const items: PdfValue[] = [];
  for (;;) {
    const item = readItem(lx);
    if (item === undefined) throw new Error(`pdf: missing ${close.name}`);
    if (item === close) return items;
    if (item instanceof Op) {
      if (item.name !== 'R') throw new Error(`pdf: unexpected ${item.name} inside ${close === CLOSE_ARRAY ? 'an array' : 'a dictionary'}`);
      items.pop();
      items.push(new Ref(items.pop() as number));
    } else items.push(item);
  }
}

function toDict(items: PdfValue[]): Map<string, PdfValue> {
  const dict = new Map<string, PdfValue>();
  for (let i = 0; i < items.length; i += 2) {
    const key = items[i];
    if (typeof key !== 'string') throw new Error('pdf: a dictionary key is not a name');
    dict.set(key, items[i + 1] ?? null);
  }
  return dict;
}

function readItem(lx: Lexer): Item | undefined {
  lx.skipSpace();
  const { s } = lx;
  if (lx.i >= s.length) return undefined;
  const c = s[lx.i];
  if (c === '<' && s[lx.i + 1] === '<') {
    lx.i += 2;
    return toDict(readSequence(lx, CLOSE_DICT));
  }
  if (c === '>' && s[lx.i + 1] === '>') {
    lx.i += 2;
    return CLOSE_DICT;
  }
  if (c === '[') {
    lx.i++;
    return readSequence(lx, CLOSE_ARRAY);
  }
  if (c === ']') {
    lx.i++;
    return CLOSE_ARRAY;
  }
  if (c === '<') return readHex(lx);
  if (c === '(') return readLiteral(lx);
  if (c === '/') return readName(lx);
  if (DELIMITERS.includes(c)) {
    lx.i++;
    return new Op(c);
  }
  const token = readToken(lx);
  if (NUMBER.test(token)) return Number(token);
  if (token === 'true' || token === 'false') return token === 'true';
  if (token === 'null') return null;
  return new Op(token);
}

interface RawObject {
  value: PdfValue;
  stream?: Uint8Array;
}

async function inflate(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data as Uint8Array<ArrayBuffer>]).stream().pipeThrough(new DecompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

class PdfFile {
  readonly objects = new Map<number, RawObject>();

  constructor(bytes: Uint8Array) {
    const text = bytesToString(bytes);
    const header = /(\d+)\s+\d+\s+obj\b/g;
    for (let match = header.exec(text); match; match = header.exec(text)) {
      const lx = new Lexer(text, match.index + match[0].length);
      const value = readItem(lx);
      if (value instanceof Op || value === undefined) continue;
      const object: RawObject = { value };
      lx.skipSpace();
      if (value instanceof Map && text.startsWith('stream', lx.i)) {
        let start = lx.i + 6;
        if (text[start] === '\r') start++;
        if (text[start] === '\n') start++;
        const length = value.get('Length');
        let end = typeof length === 'number' ? start + length : text.indexOf('endstream', start);
        if (end < start) throw new Error(`pdf: object ${match[1]} has no endstream`);
        if (typeof length !== 'number') while (end > start && (text[end - 1] === '\n' || text[end - 1] === '\r')) end--;
        object.stream = bytes.subarray(start, end);
        lx.i = end;
      }
      this.objects.set(Number(match[1]), object);
      header.lastIndex = lx.i;
    }
  }

  resolve(value: PdfValue | undefined): PdfValue | undefined {
    return value instanceof Ref ? this.objects.get(value.num)?.value : value;
  }

  dict(value: PdfValue | undefined): Map<string, PdfValue> | undefined {
    const resolved = this.resolve(value);
    return resolved instanceof Map ? resolved : undefined;
  }

  async streamData(ref: PdfValue | undefined): Promise<Uint8Array> {
    const object = ref instanceof Ref ? this.objects.get(ref.num) : undefined;
    if (object?.stream === undefined) throw new Error('pdf: expected a stream reference');
    const filter = this.resolve((object.value as Map<string, PdfValue>).get('Filter'));
    const filters = Array.isArray(filter) ? filter : filter === undefined ? [] : [filter];
    let data = object.stream;
    for (const name of filters) {
      if (name !== 'FlateDecode') throw new Error(`pdf: stream filter ${String(name)} is not supported`);
      data = await inflate(data);
    }
    return data;
  }

  async loadObjectStreams(): Promise<void> {
    for (const [num, object] of [...this.objects]) {
      if (!(object.value instanceof Map) || object.value.get('Type') !== 'ObjStm') continue;
      const text = bytesToString(await this.streamData(new Ref(num)));
      const count = object.value.get('N') as number;
      const first = object.value.get('First') as number;
      const header = new Lexer(text);
      const entries: number[] = [];
      for (let i = 0; i < count * 2; i++) entries.push(readItem(header) as number);
      for (let i = 0; i < count; i++) {
        const value = readItem(new Lexer(text, first + entries[i * 2 + 1]));
        if (value === undefined || value instanceof Op) throw new Error(`pdf: object stream ${num} is broken`);
        if (!this.objects.has(entries[i * 2])) this.objects.set(entries[i * 2], { value });
      }
    }
  }
}

interface Font {
  codeBytes: number;
  map: Map<number, string>;
  simple: boolean;
}

function utf16(bytes: string): string {
  let out = '';
  for (let i = 0; i + 1 < bytes.length; i += 2) out += String.fromCharCode((bytes.charCodeAt(i) << 8) | bytes.charCodeAt(i + 1));
  return out;
}

function codeOf(bytes: string): number {
  let code = 0;
  for (const c of bytes) code = code * 256 + c.charCodeAt(0);
  return code;
}

// A bfrange never spans more than one high byte; a larger one would loop for billions of codes.
const MAX_RANGE = 0xff;

function parseToUnicode(cmap: string): { codeBytes: number | undefined; map: Map<number, string> } {
  const lx = new Lexer(cmap);
  const map = new Map<number, string>();
  let codeBytes: number | undefined;
  let operands: PdfValue[] = [];
  for (let item = readItem(lx); item !== undefined; item = readItem(lx)) {
    if (!(item instanceof Op)) {
      operands.push(item);
      continue;
    }
    const strings = operands.filter((value): value is PdfString => value instanceof PdfString);
    if (item.name === 'endcodespacerange' && strings.length > 0) codeBytes = strings[0].bytes.length;
    if (item.name === 'endbfchar') {
      for (let i = 0; i + 1 < strings.length; i += 2) map.set(codeOf(strings[i].bytes), utf16(strings[i + 1].bytes));
    }
    if (item.name === 'endbfrange') {
      for (let i = 0; i + 2 < operands.length; i += 3) {
        const [low, high, target] = operands.slice(i, i + 3);
        if (!(low instanceof PdfString && high instanceof PdfString && (Array.isArray(target) || target instanceof PdfString))) {
          throw new Error('pdf: broken bfrange in ToUnicode map');
        }
        const from = codeOf(low.bytes);
        const to = codeOf(high.bytes);
        if (to - from > MAX_RANGE) throw new Error('pdf: bfrange in ToUnicode map is too large');
        for (let code = from; code <= to; code++) {
          if (Array.isArray(target)) {
            const entry = target[code - from];
            if (entry instanceof PdfString) map.set(code, utf16(entry.bytes));
          } else {
            const units = utf16(target.bytes);
            map.set(code, units.slice(0, -1) + String.fromCharCode(units.charCodeAt(units.length - 1) + code - from));
          }
        }
      }
    }
    operands = [];
  }
  return { codeBytes, map };
}

function winAnsi(code: number): string {
  return code >= 0x80 && code <= 0x9f ? WIN_ANSI_HIGH[code - 0x80] : String.fromCharCode(code);
}

function decodeText(font: Font, bytes: string): string {
  let out = '';
  for (let i = 0; i + font.codeBytes <= bytes.length; i += font.codeBytes) {
    const code = codeOf(bytes.slice(i, i + font.codeBytes));
    out += font.map.get(code) ?? (font.simple ? winAnsi(code) : '�');
  }
  return out;
}

type Matrix = [number, number, number, number, number, number];
const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

function multiply(m: Matrix, n: Matrix): Matrix {
  return [
    m[0] * n[0] + m[1] * n[2],
    m[0] * n[1] + m[1] * n[3],
    m[2] * n[0] + m[3] * n[2],
    m[2] * n[1] + m[3] * n[3],
    m[4] * n[0] + m[5] * n[2] + n[4],
    m[4] * n[1] + m[5] * n[3] + n[5],
  ];
}

// A kerning gap wider than a quarter em reads as a space between words.
const WORD_GAP = -250;

class PageReader {
  readonly items: TextItem[] = [];
  private readonly fonts = new Map<Map<string, PdfValue>, Font>();
  private readonly drawing = new Set<Map<string, PdfValue>>();

  constructor(
    private readonly pdf: PdfFile,
    private readonly page: number,
  ) {}

  private async font(resources: Map<string, PdfValue> | undefined, name: string): Promise<Font> {
    const dict = this.pdf.dict(this.pdf.dict(resources?.get('Font'))?.get(name));
    if (dict === undefined) throw new Error(`pdf: page ${this.page} uses missing font ${name}`);
    const cached = this.fonts.get(dict);
    if (cached) return cached;
    const simple = dict.get('Subtype') !== 'Type0';
    const toUnicode = dict.get('ToUnicode');
    if (toUnicode === undefined && !simple) throw new Error(`pdf: font ${name} has no ToUnicode map`);
    const cmap = toUnicode === undefined ? undefined : parseToUnicode(bytesToString(await this.pdf.streamData(toUnicode)));
    const font: Font = { codeBytes: cmap?.codeBytes ?? (simple ? 1 : 2), map: cmap?.map ?? new Map(), simple };
    this.fonts.set(dict, font);
    return font;
  }

  async run(content: string, resources: Map<string, PdfValue> | undefined, start: Matrix): Promise<void> {
    const lx = new Lexer(content);
    const stack: Matrix[] = [];
    let ctm = start;
    let tm = IDENTITY;
    let tlm = IDENTITY;
    let leading = 0;
    let font: Font | undefined;
    let operands: PdfValue[] = [];
    const nums = () => operands as number[];
    const moveLine = (tx: number, ty: number) => {
      tlm = multiply([1, 0, 0, 1, tx, ty], tlm);
      tm = tlm;
    };
    const show = (parts: PdfValue[]) => {
      const chosen = font;
      if (chosen === undefined) throw new Error(`pdf: page ${this.page} shows text before choosing a font`);
      const text = parts.map((part) =>
        part instanceof PdfString ? decodeText(chosen, part.bytes) : (part as number) < WORD_GAP ? ' ' : '',
      );
      const at = multiply(tm, ctm);
      this.items.push({ page: this.page, x: at[4], y: at[5], text: text.join('') });
    };
    for (let item = readItem(lx); item !== undefined; item = readItem(lx)) {
      if (!(item instanceof Op)) {
        operands.push(item);
        continue;
      }
      switch (item.name) {
        case 'q':
          stack.push(ctm);
          break;
        case 'Q':
          ctm = stack.pop() ?? ctm;
          break;
        case 'cm':
          ctm = multiply(nums() as Matrix, ctm);
          break;
        case 'BT':
          tm = IDENTITY;
          tlm = IDENTITY;
          break;
        case 'Tf':
          font = await this.font(resources, operands[0] as string);
          break;
        case 'TL':
          leading = nums()[0];
          break;
        case 'Td':
          moveLine(nums()[0], nums()[1]);
          break;
        case 'TD':
          leading = -nums()[1];
          moveLine(nums()[0], nums()[1]);
          break;
        case 'Tm':
          tm = nums() as Matrix;
          tlm = tm;
          break;
        case 'T*':
          moveLine(0, -leading);
          break;
        case 'Tj':
          show(operands.slice(0, 1));
          break;
        case "'":
        case '"':
          moveLine(0, -leading);
          show(operands.slice(-1));
          break;
        case 'TJ':
          show(operands[0] as PdfValue[]);
          break;
        case 'Do':
          await this.form(resources, operands[0] as string, ctm);
          break;
        case 'BI':
          this.skipInlineImage(lx);
          break;
      }
      operands = [];
    }
  }

  private skipInlineImage(lx: Lexer): void {
    const data = /\sID\s/g;
    data.lastIndex = lx.i;
    const end = /\sEI(?=\s|$)/g;
    end.lastIndex = data.exec(lx.s) === null ? lx.s.length : data.lastIndex;
    if (end.exec(lx.s) === null) throw new Error(`pdf: page ${this.page} has a broken inline image`);
    lx.i = end.lastIndex;
  }

  private async form(resources: Map<string, PdfValue> | undefined, name: string, ctm: Matrix): Promise<void> {
    const ref = this.pdf.dict(resources?.get('XObject'))?.get(name);
    const dict = this.pdf.dict(ref);
    if (dict?.get('Subtype') !== 'Form') return;
    if (this.drawing.has(dict)) throw new Error(`pdf: page ${this.page} has a form XObject that draws itself`);
    const matrix = (this.pdf.resolve(dict.get('Matrix')) as Matrix | undefined) ?? IDENTITY;
    const own = this.pdf.dict(dict.get('Resources')) ?? resources;
    this.drawing.add(dict);
    try {
      await this.run(bytesToString(await this.pdf.streamData(ref)), own, multiply(matrix, ctm));
    } finally {
      this.drawing.delete(dict);
    }
  }
}

interface PageEntry {
  page: Map<string, PdfValue>;
  resources: Map<string, PdfValue> | undefined;
}

function pageList(pdf: PdfFile): PageEntry[] {
  const catalog = [...pdf.objects.values()].find((object) => object.value instanceof Map && object.value.get('Type') === 'Catalog');
  if (catalog === undefined) throw new Error('pdf: no document catalog');
  const pages: PageEntry[] = [];
  const walk = (node: Map<string, PdfValue> | undefined, inherited: Map<string, PdfValue> | undefined, depth: number) => {
    if (node === undefined || depth > 64) throw new Error('pdf: broken page tree');
    const resources = pdf.dict(node.get('Resources')) ?? inherited;
    if (node.get('Type') === 'Page') pages.push({ page: node, resources });
    else for (const kid of (pdf.resolve(node.get('Kids')) as PdfValue[] | undefined) ?? []) walk(pdf.dict(kid), resources, depth + 1);
  };
  walk(pdf.dict((catalog.value as Map<string, PdfValue>).get('Pages')), undefined, 0);
  return pages;
}

// Every string a page shows, at its start point in page space (y grows upward). Covers the fonts and filters
// report generators use: FlateDecode, object streams, simple WinAnsi fonts and ToUnicode maps.
export async function readPdfText(bytes: Uint8Array): Promise<TextItem[]> {
  if (!bytesToString(bytes.subarray(0, 1024)).includes('%PDF-')) throw new Error('pdf: not a PDF file');
  const pdf = new PdfFile(bytes);
  await pdf.loadObjectStreams();
  const items: TextItem[] = [];
  for (const [index, { page, resources }] of pageList(pdf).entries()) {
    const reader = new PageReader(pdf, index + 1);
    const contents = pdf.resolve(page.get('Contents'));
    const refs = Array.isArray(contents) ? contents : contents === undefined ? [] : [page.get('Contents') as PdfValue];
    const streams = await Promise.all(refs.map((ref) => pdf.streamData(ref)));
    await reader.run(streams.map(bytesToString).join('\n'), resources, IDENTITY);
    items.push(...reader.items);
  }
  return items;
}

// Items grouped into lines, top of the page first; items within `tolerance` points of a line's y join it.
export function textLines(items: TextItem[], tolerance = 2): TextLine[] {
  const sorted = [...items].sort((a, b) => a.page - b.page || b.y - a.y || a.x - b.x);
  const lines: TextLine[] = [];
  for (const item of sorted) {
    const last = lines[lines.length - 1];
    if (last && last.page === item.page && last.y - item.y <= tolerance) last.cells.push({ x: item.x, text: item.text });
    else lines.push({ page: item.page, y: item.y, cells: [{ x: item.x, text: item.text }] });
  }
  for (const line of lines) line.cells.sort((a, b) => a.x - b.x);
  return lines;
}
