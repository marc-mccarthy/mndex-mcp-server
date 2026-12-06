# Duluth Building Permits (ePlace)

Created: 2026-12-06 · Last updated: 2026-12-06

Building, trade, roofing, solar and other permits issued by the City of Duluth (Construction Services &
Inspections), searched in ePlace, the city's Tyler EnerGov Self Service portal:
<https://eplace.duluthmn.gov/energov_prod/selfservice#/search>, linked from
[Permit or Property History](https://duluthmn.gov/csi/permit-or-property-history/). The city says more
detail needs a contractor or public ePlace account; the search itself needs none. History before 1992 is by
request only. No open-data permit layer or report download was found. Registry entry: `duluth-permits`.

## Terms

- `duluthmn.gov/robots.txt`: 404. Footer: "© City of Duluth, Minnesota. All Rights Reserved | Disclaimers".
- [Disclaimers](https://duluthmn.gov/disclaimers/), "Copyright" (quoted in full in
  `docs/sources/duluth-bids.md`): "you may not: distribute the text or graphics to others without the express
  written permission of the City of Duluth; "mirror" this information on your server without our permission
  ... Commercial use of the materials is prohibited without the written permission of the City of Duluth."
- No clause on bots or automated access. ePlace is the city's own host (`eplace.duluthmn.gov`); its own pages
  were not checked for separate terms.

Result: `automation_allowed: unclear` (no bot ban, so captured and sampled), `cost_model: non-commercial-only`
(commercial use needs written permission, and MNdex is sold), `status: needs-human`, as for `duluth-bids`.

## Endpoints

Base: `https://eplace.duluthmn.gov/energov_prod/selfservice`. Same Tyler EnerGov API as `saint-paul-permits`
(see `docs/sources/saint-paul-permits.md` for the request body, paging and the detail and contacts calls).
Tenant headers: `tenantid: 1`, `tenantname: DuluthMN_PROD`, `tyler-tenanturl: DuluthMN_PROD`,
`tyler-tenant-culture: en-US`.

| Endpoint | Use |
| -------- | --- |
| `POST {base}/api/energov/search/search` | Search permits, plans, inspections, code cases, licenses (sample saved) |
| `GET {base}/api/energov/search/criteria` | Search form setup |
| `GET {base}/api/Home/GetTenants` | Tenant id and name |
| `GET {base}/api/energov/inspections/search/setup`, `.../codecases/search/setup` | Setup for other modules |
| `GET https://eplace.duluthmn.gov/arcgis/search/address`, `.../parcel` and others | Address and parcel lookups (found in the page script) |

`pnpm capture` recorded 107 endpoints from the city's `/eplace` page and the search page with its scripts in
`captures/duluth-permits/endpoints.json`.

## Size (2026-12-06)

The St. Paul permit search body (`samples/saint-paul-permits/search-request.json`, `IssueDateFrom`
2026-11-01, sorted by issue date descending) returned `PermitsFound` 242,998 and `TotalPages` 48,600 at 5 per
page; the date filter seems to be ignored in that body, so 242,998 is likely every permit. The newest issue
date was 2026-12-04.

## Fields

Search rows: `CaseNumber` (e.g. `CSBLDGRM-2612-1470`: type code, YYMM, sequence), `CaseType`, `CaseWorkclass`,
`CaseStatus`, `IssueDate`, `ApplyDate`, `ExpireDate`, `FinalDate`, `Address` (parts and `FullAddress`),
`MainParcel`, `Description`. Contractor and value would come from the detail and contacts calls, as in St.
Paul (not fetched here).

## Join keys

- `MainParcel` is the St. Louis County parcel number with dashes (`010-2710-05450`); St. Louis County is in
  `open-parcels` (not matched here).
- Contractor names only through the contacts call.

## Quirks

- Address parts are padded with spaces (`"PreDirection": " "`, `2401   Anderson Rd`).
