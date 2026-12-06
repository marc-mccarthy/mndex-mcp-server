export type CatalogRow = {
  key: string;
  method: string;
  url: string;
  source: string;
  cls: string;
  evidence: string;
  tools: string[];
  toolNote: string;
};

export type Manual = Record<
  string,
  { ingest?: string | boolean; tests?: boolean; deployed?: string; verifiedLive?: string; note?: string }
>;

export type RepoState = {
  catalog: CatalogRow[];
  captures: Map<string, Map<string, 'network' | 'script'>>;
  samples: Set<string>;
  fixtures: Set<string>;
  sourceDocs: Set<string>;
  registry: Map<string, string>;
  schema: string;
  tools: Set<string>;
  manual: Manual;
};

export type TrackerRow = CatalogRow & {
  captured: 'network' | 'script' | undefined;
  sample: boolean;
  fixture: boolean;
  sourceDoc: boolean;
  registryStatus: string | undefined;
  schemaMapped: boolean;
  missingTools: string[];
  own: Manual[string];
};

export const HEADERS: string[];
export function parseCatalog(text: string): CatalogRow[];
export function parseRegistry(text: string): Map<string, string>;
export function parseRegisteredTools(text: string): Set<string>;
export function parseCaptures(json: string): Map<string, 'network' | 'script'>;
export function parseManual(json: string, knownKeys: Set<string>): Manual;
export function buildRows(state: RepoState): TrackerRow[];
export function renderHtml(rows: TrackerRow[], generatedAt: string): string;
export function readRepo(root?: string): RepoState;
