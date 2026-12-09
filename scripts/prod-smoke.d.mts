export function smokeUrls(mcpUrl: string | undefined): { home: URL; mcp: URL; oauthMcp: URL; oauthMetadata: URL };

export function runChecks(urls: ReturnType<typeof smokeUrls>): Promise<void>;
