# Duluth Licenses (ePlace, Tyler EnerGov Self Service)

Created: 2026-12-07 · Last updated: 2026-12-07

The License module of Duluth's ePlace (<https://eplace.duluthmn.gov/energov_prod/selfservice#/search>), the same
system, API and terms as [duluth-permits](duluth-permits.md). The license search lists 7,864 licenses
(2026-12-07); the newest 40 were all rental licenses (single family, duplex, multi dwelling), applied for from
2026-11-30 to 2026-12-06 (`samples/duluth-licenses/search-recent.json`). Registry entry: `duluth-licenses`.

## Terms

Same as `duluth-permits`: the city's [Disclaimers](https://duluthmn.gov/disclaimers/) say "Commercial use of the
materials is prohibited without the written permission of the City of Duluth" and forbid redistributing or
mirroring without permission; no clause on bots. Result: `automation_allowed: unclear`, `cost_model:
non-commercial-only` (MNdex is sold), `status: needs-human`. Better route: the city's written permission for
commercial reuse; row in `docs/access-options.md`. No fixture: the source is out of scope until the owner gets that
permission.

## Endpoints

`POST https://eplace.duluthmn.gov/energov_prod/selfservice/api/energov/search/search` with the headers
`tenantid: 1`, `tenantname: DuluthMN_PROD`, `tyler-tenanturl: DuluthMN_PROD` and the license search body of
[shakopee-licenses](shakopee-licenses.md) (`FilterModule: 10`). The fields are those of `saint-paul-licenses`; the
same ingestion would apply once permission exists.
