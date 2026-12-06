export type Described = { method: string; url: string; query: string[] };

export type Endpoint = Described & {
  foundIn: string[];
  pages: string[];
  count: number;
  status?: number;
  contentType?: string;
};

export type Sighting = Omit<Endpoint, 'count'>;

export type Exchange = {
  method: string;
  url: string;
  startedDateTime: string;
  requestHeaders?: Record<string, string>;
  postData?: string;
  status?: number;
  responseHeaders?: Record<string, string>;
  contentType?: string;
  body?: string;
};

export function isRecorded(resourceType: string, url: string): boolean;
export function parsePlaywrightRequests(text: string, pageUrl: string): Sighting[];
export function describe(method: string, rawUrl: string): Described;
export function mineScript(text: string, pageUrl: string): Described[];
export function mergeEndpoints(existing: Endpoint[], sightings: Sighting[]): Endpoint[];
export function toHar(exchanges: Exchange[], pageUrl: string): { log: { entries: unknown[]; pages: unknown[] } & Record<string, unknown> };
