# MNdex

Created: 2026-11-29 · Last updated: 2026-12-06

Minnesota public records as an MCP server for Claude and other MCP clients.

MNdex gathers official Minnesota state and local public data into its own database each night and
answers questions about it through MCP tools. It is built in three parts:

1. **Contractors and trades**: bids, contractor licenses, building permits, parcels, inspections.
2. **Minnesota businesses**: business filings, professional licenses, state contract awards and vendor
   payments, business permits.
3. **All things Minnesota**: lakes and parks, roads, schools, public meetings, environment, transit,
   elections.

## Status

Source discovery for Part 1 is next: `pnpm discover` runs it unattended from `docs/discovery-prompt.md`
and logs to `docs/progress.md`. `pnpm tracker` shows every endpoint found and how far each has got. The
server runs, but its only tool is `mndex_status`, which reports the version and whether the database
answers.

## Use

Add the server's `/mcp` URL as a custom connector in Claude (Settings → Connectors). It speaks MCP
over Streamable HTTP and needs no sign-in today.

## Develop

Needs Node 26, pnpm and the 1Password CLI (`op`). Commands, layout and test rules are in
`CLAUDE.md`.

```sh
pnpm install
pnpm test
pnpm worker:dev
```

## License

MIT
