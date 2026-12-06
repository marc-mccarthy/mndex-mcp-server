const EOCD_SIGNATURE = 0x06054b50;
const CENTRAL_SIGNATURE = 0x02014b50;
const LOCAL_SIGNATURE = 0x04034b50;
const EOCD_MIN_BYTES = 22;
const MAX_COMMENT_BYTES = 0xffff;

interface ZipEntry {
  method: number;
  compressedSize: number;
  localOffset: number;
}

function findEndOfCentralDirectory(view: DataView): number {
  const lowest = Math.max(0, view.byteLength - EOCD_MIN_BYTES - MAX_COMMENT_BYTES);
  for (let offset = view.byteLength - EOCD_MIN_BYTES; offset >= lowest; offset--) {
    if (view.getUint32(offset, true) === EOCD_SIGNATURE) return offset;
  }
  throw new Error('xlsx: not a zip file (no end of central directory)');
}

function readEntries(bytes: Uint8Array): Map<string, ZipEntry> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const end = findEndOfCentralDirectory(view);
  const count = view.getUint16(end + 10, true);
  let offset = view.getUint32(end + 16, true);
  const entries = new Map<string, ZipEntry>();
  const decoder = new TextDecoder();
  for (let i = 0; i < count; i++) {
    if (view.getUint32(offset, true) !== CENTRAL_SIGNATURE) throw new Error('xlsx: broken zip central directory');
    const nameLength = view.getUint16(offset + 28, true);
    const name = decoder.decode(bytes.subarray(offset + 46, offset + 46 + nameLength));
    entries.set(name, {
      method: view.getUint16(offset + 10, true),
      compressedSize: view.getUint32(offset + 20, true),
      localOffset: view.getUint32(offset + 42, true),
    });
    offset += 46 + nameLength + view.getUint16(offset + 30, true) + view.getUint16(offset + 32, true);
  }
  return entries;
}

async function inflate(data: Uint8Array<ArrayBuffer>): Promise<Uint8Array> {
  const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function readEntry(bytes: Uint8Array<ArrayBuffer>, entries: Map<string, ZipEntry>, name: string): Promise<string | null> {
  const entry = entries.get(name);
  if (entry === undefined) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const local = entry.localOffset;
  if (view.getUint32(local, true) !== LOCAL_SIGNATURE) throw new Error(`xlsx: broken zip entry ${name}`);
  const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
  const data = bytes.subarray(start, start + entry.compressedSize);
  if (entry.method === 0) return new TextDecoder().decode(data);
  if (entry.method === 8) return new TextDecoder().decode(await inflate(data));
  throw new Error(`xlsx: ${name} uses zip method ${entry.method}; only stored and deflate are read`);
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

function decodeXml(value: string): string {
  return value.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (_, entity: string) => {
    if (entity.startsWith('#x')) return String.fromCodePoint(Number.parseInt(entity.slice(2), 16));
    if (entity.startsWith('#')) return String.fromCodePoint(Number(entity.slice(1)));
    return ENTITIES[entity];
  });
}

// A string item's text is every <t> run joined; phonetic runs (<rPh>) are reading aids, not text.
function textRuns(xml: string): string {
  const runs = xml.replace(/<rPh\b[\s\S]*?<\/rPh>/g, '').matchAll(/<t(?:\s[^>]*?)?(?<!\/)>([\s\S]*?)<\/t>/g);
  return Array.from(runs, (run) => decodeXml(run[1])).join('');
}

function sharedStrings(xml: string | null): string[] {
  if (xml === null) return [];
  return Array.from(xml.matchAll(/<si\b[^>]*?\/>|<si\b[^>]*>([\s\S]*?)<\/si>/g), (item) => textRuns(item[1] ?? ''));
}

function columnIndex(letters: string): number {
  let index = 0;
  for (const letter of letters) index = index * 26 + letter.charCodeAt(0) - 64;
  return index - 1;
}

function cellValue(type: string | undefined, body: string, strings: string[]): string {
  if (type === 'inlineStr') return textRuns(body);
  const value = /<v\b[^>]*>([\s\S]*?)<\/v>/.exec(body)?.[1];
  if (value === undefined) return '';
  if (type !== 's') return decodeXml(value);
  const text = strings[Number(value)];
  if (text === undefined) throw new Error(`xlsx: cell points to missing shared string ${value}`);
  return text;
}

// Numbers stay as written, so dates come back as Excel serial days.
export async function readFirstSheet(bytes: Uint8Array<ArrayBuffer>): Promise<string[][]> {
  const entries = readEntries(bytes);
  const sheet = await readEntry(bytes, entries, 'xl/worksheets/sheet1.xml');
  if (sheet === null) throw new Error('xlsx: no xl/worksheets/sheet1.xml');
  const strings = sharedStrings(await readEntry(bytes, entries, 'xl/sharedStrings.xml'));
  const rows: string[][] = [];
  for (const cell of sheet.matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
    const attributes = cell[1];
    const ref = /\br="([A-Z]+)(\d+)"/.exec(attributes);
    if (ref === null) throw new Error('xlsx: a cell has no r="A1" reference');
    const type = /\bt="([^"]*)"/.exec(attributes)?.[1];
    const row = Number(ref[2]) - 1;
    const values = rows[row] ?? [];
    rows[row] = values;
    values[columnIndex(ref[1])] = cellValue(type, cell[2] ?? '', strings);
  }
  return Array.from(rows, (row) => Array.from(row ?? [], (value) => value ?? ''));
}

// Excel's 1900 date system counts from 1899-12-30 (it treats 1900 as a leap year), right for every date after 1900-02-28.
export function excelSerialToIso(serial: number): string {
  return new Date(Date.UTC(1899, 11, 30) + Math.floor(serial) * 86_400_000).toISOString().slice(0, 10);
}
