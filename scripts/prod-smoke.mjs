import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';

export function smokeUrls(mcpUrl) {
  const value = mcpUrl?.trim() ?? '';
  if (!value) throw new Error('MCP_URL is empty; set it to the production /mcp URL, e.g. https://mndex.example/mcp');
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`MCP_URL is not a URL: "${value}"`);
  }
  if (url.protocol !== 'https:' || url.pathname !== '/mcp' || url.search || url.hash) {
    throw new Error(`MCP_URL must be an https:// URL ending in /mcp, got "${value}"`);
  }
  return { home: new URL('/', url), mcp: url };
}

function check(name, condition, detail) {
  if (!condition) throw new Error(`${name}: ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`);
  console.log(`ok - ${name}`);
}

async function runChecks({ home, mcp }) {
  const page = await fetch(home);
  check('GET / serves the home page', page.status === 200 && (await page.text()).includes('MNdex'), `status ${page.status}`);
  const badKey = await fetch(mcp, { method: 'POST', headers: { Authorization: 'Bearer mndex_wrong' } });
  check('a bad key is a 401', badKey.status === 401, `status ${badKey.status}`);

  const client = new Client({ name: 'mndex-prod-smoke', version: '0.0.0' });
  await client.connect(new StreamableHTTPClientTransport(mcp));
  try {
    const { tools } = await client.listTools();
    const names = tools.map((tool) => tool.name);
    check('tools/list names mndex_status', names.includes('mndex_status'), names);
    const status = await client.callTool({ name: 'mndex_status', arguments: {} });
    check('mndex_status answers', status.isError !== true, status.content?.[0]?.text ?? '');
  } finally {
    await client.close();
  }
}

async function main() {
  await runChecks(smokeUrls(process.env.MCP_URL));
  console.log('prod smoke passed');
}

if (import.meta.main) {
  main().catch((error) => {
    console.error(`prod-smoke: ${error.message}`);
    process.exit(1);
  });
}
