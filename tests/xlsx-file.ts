// Builds small xlsx (zip) files for tests: entries stored (method 0) or deflated (method 8), CRCs left zero.

async function deflateRaw(data: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> {
  const stream = new Blob([data]).stream().pipeThrough(new CompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

function header(size: number, fields: [number, 2 | 4][]): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(size);
  const view = new DataView(bytes.buffer);
  let offset = 0;
  for (const [value, width] of fields) {
    if (width === 2) view.setUint16(offset, value, true);
    else view.setUint32(offset, value, true);
    offset += width;
  }
  return bytes;
}

export async function buildZip(files: Record<string, string>, method: 0 | 8 = 8): Promise<Uint8Array<ArrayBuffer>> {
  const encoder = new TextEncoder();
  const parts: Uint8Array<ArrayBuffer>[] = [];
  const central: Uint8Array<ArrayBuffer>[] = [];
  let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const nameBytes = encoder.encode(name);
    const raw = encoder.encode(content);
    const data = method === 8 ? await deflateRaw(raw) : raw;
    const local = header(30, [
      [0x04034b50, 4],
      [20, 2],
      [0, 2],
      [method, 2],
      [0, 2],
      [0, 2],
      [0, 4],
      [data.length, 4],
      [raw.length, 4],
      [nameBytes.length, 2],
      [0, 2],
    ]);
    central.push(
      header(46, [
        [0x02014b50, 4],
        [20, 2],
        [20, 2],
        [0, 2],
        [method, 2],
        [0, 2],
        [0, 2],
        [0, 4],
        [data.length, 4],
        [raw.length, 4],
        [nameBytes.length, 2],
        [0, 2],
        [0, 2],
        [0, 2],
        [0, 2],
        [0, 4],
        [offset, 4],
      ]),
      nameBytes,
    );
    parts.push(local, nameBytes, data);
    offset += local.length + nameBytes.length + data.length;
  }
  const centralSize = central.reduce((sum, part) => sum + part.length, 0);
  const count = Object.keys(files).length;
  const end = header(22, [
    [0x06054b50, 4],
    [0, 2],
    [0, 2],
    [count, 2],
    [count, 2],
    [centralSize, 4],
    [offset, 4],
    [0, 2],
  ]);
  const all = [...parts, ...central, end];
  const out = new Uint8Array(all.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of all) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

const escapeXml = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// Cells keyed "B5": numeric text becomes a number cell, anything else a shared string.
export async function buildXlsx(cells: Record<string, string>, method: 0 | 8 = 8): Promise<Uint8Array<ArrayBuffer>> {
  const strings: string[] = [];
  const xmlCells = Object.entries(cells).map(([ref, value]) => {
    if (/^-?\d+(\.\d+)?$/.test(value)) return `<c r="${ref}"><v>${value}</v></c>`;
    strings.push(value);
    return `<c r="${ref}" t="s"><v>${strings.length - 1}</v></c>`;
  });
  const sheet = `<?xml version="1.0" encoding="UTF-8"?><worksheet><sheetData><row>${xmlCells.join('')}</row></sheetData></worksheet>`;
  const shared = `<?xml version="1.0" encoding="UTF-8"?><sst>${strings.map((s) => `<si><t xml:space="preserve">${escapeXml(s)}</t></si>`).join('')}</sst>`;
  return buildZip({ 'xl/worksheets/sheet1.xml': sheet, 'xl/sharedStrings.xml': shared }, method);
}
