interface Entry {
  value: string;
  metadata: unknown;
}

type GetType = 'text' | 'json' | { type?: 'text' | 'json' };

// The slice of KVNamespace the OAuth library uses (get, put, delete, list by prefix), in memory, with no expiry.
export class MemoryKv {
  readonly entries = new Map<string, Entry>();

  async get(key: string, type: GetType = 'text'): Promise<unknown> {
    const entry = this.entries.get(key);
    if (entry === undefined) return null;
    const kind = typeof type === 'string' ? type : (type.type ?? 'text');
    return kind === 'json' ? JSON.parse(entry.value) : entry.value;
  }

  async put(key: string, value: string, options: { metadata?: unknown } = {}): Promise<void> {
    this.entries.set(key, { value, metadata: options.metadata ?? null });
  }

  async delete(key: string): Promise<void> {
    this.entries.delete(key);
  }

  async list(options: { prefix?: string } = {}) {
    const keys = [...this.entries]
      .filter(([name]) => name.startsWith(options.prefix ?? ''))
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([name, entry]) => ({ name, metadata: entry.metadata }));
    return { keys, list_complete: true, cacheStatus: null };
  }

  keysStartingWith(prefix: string): string[] {
    return [...this.entries.keys()].filter((name) => name.startsWith(prefix));
  }
}

export const kvBinding = (kv: MemoryKv) => kv as unknown as KVNamespace;
