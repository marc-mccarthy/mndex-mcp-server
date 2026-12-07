# Transparency MN Open Checkbook

Created: 2026-12-07 · Last updated: 2026-12-07

Minnesota Management and Budget (MMB) publishes state agencies' contracts, grants, purchase orders and payments
from SWIFT, the state accounting and procurement system, in an Oracle Business Intelligence (OBIEE) site called MN
Open Checkbook. MMB's [Contracts and Grants page](https://mn.gov/mmb/transparency-mn/contracts-grants.jsp) links
to it: "information is updated nightly to reflect activity and transactions from the previous day", and "all
selected data can be downloaded". Minn. Stat. 16A.056 requires the database. Registry entry: `mmb-transparency`.

## Terms

- mn.gov: "State agency authored documents are in the public domain. Copyright and access restrictions apply."
  ([about this site](https://mn.gov/admin/about/about-this-site.jsp)).
- The portal has no terms, bot or reuse clause. `https://transparency.systems.state.mn.us/robots.txt` is a 404.
- Every portal page loads a ShieldSquare (Radware) script (`/18f5227b-.../stormcaster.js`, `validate.perfdrive.com`).
  Plain HTTP passed it on 2026-12-07. mn.gov's own MMB pages answered plain HTTP with a ShieldSquare captcha after
  the first request (`samples/mmb-transparency/index.html` is that captcha page).

Result: `cost_model: free`, `automation_allowed: unclear` (no bot clause, but a bot-protection script), `status:
verified`. A scheduled MMB extract is the better route.

## Endpoints

All on `https://transparency.systems.state.mn.us/analytics/`.

| Endpoint | What it does |
| -------- | ------------ |
| `GET TransPortalPublicEntry?Dashboard&PortalPath=/shared/Citizens Portal/_portal/<Contracts\|Grants\|Purchase Orders\|Payments>` | Signs in as the guest user `MNIT_TRANSGUEST` and sets the session cookie (`ORA_BIPS_NQID`), then a script opens `saw.dll?Dashboard` |
| `GET saw.dll?Go&Path=<analysis path>&Format=csv` (or `xml`) | Runs a saved analysis and returns its result; needs the session cookie and a browser-like user agent |
| `POST saw.dll?ReloadDashboard`, `saw.dll?DownloadStatus` | Browser-only dashboard refresh and export polling |

A user agent that does not look like a browser gets "Your browser is not supported by Oracle BI Presentation
Services." With `Mozilla/5.0 (Macintosh; ...) Gecko/20100101 Firefox/156.0 MNdex-discovery` the entry URL signs
in and the Go URL returns `text/csv`.

## Contracts 2.0 - Main Report

Path `/shared/Citizens Portal/Contracts/Contracts 2.0 - Main Report`. The XML export's schema gives each column's
formula (subject area `CP Citizens Portal Contract Totals`):

| CSV column | Type | Formula | Notes |
| ---------- | ---- | ------- | ----- |
| Contract Id | text | `SUBSTRING("Contracts"."Contract Id" FROM 16 FOR 10)` | 10 digits, e.g. `0000293697` |
| Start Date | timestamp | `"Contracts"."Contract Begin Date"` | `YYYY-MM-DD 00:00:00` |
| End Date | timestamp | `"Contracts"."Contract Expire Date"` | |
| Contract Type | text | `"Contracts"."Contract Type"` | e.g. `PT - Prof/Tech Services Contract`, `RECS - Commerical Real Estate Lease` |
| Payee | text | `"Supplier Address"."Name1"` | Vendor name as entered; other agencies appear as payees on interagency contracts |
| Total Contract Amount | number | `"Fact Contract Total"."Contract Total Amount"` | Often a not-to-exceed amount, not money paid |
| Drill | text | constant `Payments` | Drill link to payments; skip |
| Contract Id (2nd) | text | `"Contracts"."Contract Id"` | 25-digit padded id |
| Agency | text | `"BusinessUnit"."AgencyName"` | |

The dashboard's required prompt is "Contracts Active in Fiscal Year". Its browser export for FY2027 (taken
2026-12-07) has 43,584 rows (7.4 MB). The Go URL with no prompt returns all years sorted by agency and stopped at
35,620 rows (6.1 MB) in under 30 seconds, so it is capped or cut short. Adding `P0=1&P1=gt&P2="Contracts"."Contract
Id"&P3=<id>` (also with the subject area, and with `Action=Navigate`) did not filter: the same 35,620 rows came back.

Sample: `samples/mmb-transparency/contracts-go.csv` (5 rows). Fixture: `fixtures/mmb-transparency.json`.

## Payments, grants and purchase orders

- Payments dashboard: `Payments 5.0 - by Agency` (agency totals for a budget year) and views by payee, expense
  type, fund and program (`Payments 5.2` is the payee view, which needs a payee chosen first). Statute 16A.056
  excludes aid to local governments, payments to state employees and payments to individuals under assistance
  programs; some payee names are masked as not public.
- Grants and Purchase Orders are their own dashboards with the same entry URL pattern. Not yet explored.

## Build notes

- Ingestion needs a way to fetch one fiscal year (or new contracts only). Until the Go URL filter works, the only
  proven filter is the browser prompt. A build chunk should first try the OBIEE prompt values through a Go URL
  (for example `saw.dll?Dashboard&PortalPath=...&Action=Navigate&col1=...&val1=...`) or the analysis' `Options`
  and log a `BLOCKED:` if none filters.
- Production pacing applies (`SOURCE_REQUEST_DELAY_MS`); the user agent must look like a browser and still name
  MNdex and its contact (`SOURCE_USER_AGENT`).
- Payee names join to licenses and bids by name only (`name_norm`); there is no vendor id or SOS file number in
  the main report.
