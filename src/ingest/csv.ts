// Streams records so a large export never sits in memory whole; handles quoted commas, newlines and "" escapes.
export async function* parseCsv(body: ReadableStream<BufferSource>): AsyncGenerator<string[]> {
  const reader = body.pipeThrough(new TextDecoderStream()).getReader();
  let record: string[] = [];
  let field = '';
  let inQuotes = false;
  let quoteSeen = false;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      for (const char of value) {
        if (inQuotes) {
          if (quoteSeen) {
            quoteSeen = false;
            if (char === '"') {
              field += '"';
              continue;
            }
            inQuotes = false;
          } else {
            if (char === '"') quoteSeen = true;
            else field += char;
            continue;
          }
        }
        // Only a field's first character opens quotes: Blaine writes inch marks (`1" Water Meter`) unescaped.
        if (char === '"' && field === '') inQuotes = true;
        else if (char === ',') {
          record.push(field);
          field = '';
        } else if (char === '\n') {
          record.push(field);
          field = '';
          if (record.length > 1 || record[0] !== '') yield record;
          record = [];
        } else if (char !== '\r') field += char;
      }
    }
    if (field !== '' || record.length > 0) {
      record.push(field);
      yield record;
    }
  } finally {
    await reader.cancel();
  }
}
