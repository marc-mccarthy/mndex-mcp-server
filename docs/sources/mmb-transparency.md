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
  the first request.

Result: `cost_model: free`, `automation_allowed: unclear` (no bot clause, but a bot-protection script), `status:
verified`. A scheduled MMB extract is the better route.

## Endpoints

All on `https://transparency.systems.state.mn.us/analytics/`.

| Endpoint | What it does |
| -------- | ------------ |
| `GET TransPortalPublicEntry?Dashboard&PortalPath=/shared/Citizens Portal/_portal/<Contracts\|Grants\|Purchase Orders\|Payments>` | Signs in as the guest user `MNIT_TRANSGUEST` and sets the session cookie (`ORA_BIPS_NQID`), then a script opens `saw.dll?Dashboard` |
| `GET saw.dll?Go&Path=<analysis path>&Format=csv` (or `xml`) | Runs a saved analysis and returns its result; needs the session cookie and a browser-like user agent |
| `GET saw.dll?Go&Path=<analysis path>&Action=Navigate&Format=csv&P0=1&P1=eq&P2=<column>&P3="<value>"` | Same, with a value for the analysis' "is prompted" filter column; filters only that kind of column |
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
The reason: the dashboard prompt (on `"Contracts"."Contract Begin Year"`) sets the page variable
`dashboard.currentPage.variables['Fiscal_Year']`, and the report filters on that variable, not on a prompted column.
A Go URL cannot set a page variable, and `P` values on `"Contracts"."Contract Begin Year"` (quoted and unquoted, with
`Action=Navigate`) also returned the same 6.1 MB.

Sample: `samples/mmb-transparency/contracts-go.csv` (5 rows). Fixture: `fixtures/mmb-transparency.json`.

## Payments 5.2 - by Payee

Path `/shared/Citizens Portal/Payments/Payments 5.2 - by Payee` (subject area `CP Citizens Portal Expenditures`), the
dashboard's Payee View tab. Two columns: `Payee` (text, the supplier name as entered, sometimes with a leading space;
people appear as `LAST FIRST`, e.g. `MCLEAN JOHN`) and `Payment Amount` (number, dollars paid in the budget year).
No payee id, address, agency or date. Payee cells do not drill; the Payee prompt on the page narrows the table only.

The report filters on the prompted column `"Budget Calendar"."Budget Period"` (default: the session variable
`NQ_SESSION.DFLT_BDGT_PERIOD`, the current budget year). With no `P` values the Go URL returns every year summed
(1.9 MB; `THE GARDENS AT FOLEY LLC` at $25,359,955). With
`Action=Navigate&P0=1&P1=eq&P2="Budget Calendar"."Budget Period"&P3="2027"` it returns budget year 2027 only: 34,009
payees, 1.06 MB, in 14 seconds, matching the dashboard ($1,924,520 for that payee). Without `Action=Navigate` the
filter is ignored. Taken 2026-12-07.

Sample: `samples/mmb-transparency/payments-by-payee-2027.csv` (5 rows). Fixture key `paymentsByPayeeCsv`.

## Other payment views, grants and purchase orders

- `Payments 5.0 - by Agency` (agency totals for a budget year) and views by expense type, fund and program. Statute
  16A.056 excludes aid to local governments, payments to state employees and payments to individuals under assistance
  programs; some payee names are masked as not public.
- Grants and Purchase Orders are their own dashboards with the same entry URL pattern. Not yet explored.

## Ingestion

`src/ingest/mmb-transparency.ts`, daily. Each pass signs in as the guest (session cookie through
`src/ingest/cookie-jar.ts`), then runs three steps, resuming across ticks from the step and the last key written
(rows go in key order):

- Payments for the prior and current budget years (the budget year starts July 1, Central), one Go URL each, into
  `payments` with `payer_agency_id` `state-mn`. `source_record_id` is `<budget year>:<Payee trimmed>`; payee names
  that differ only by surrounding spaces are summed. A blank amount fails the run. Payees missing from a complete
  year's export are marked removed, with their people_index rows.
- Contracts from the unfiltered report into `contract_awards`, keyed by the 10-digit `Contract Id`; each agency is
  seeded into `agencies` as `state-<slug>`. The export stops at about 35,620 rows of all years, so contracts it
  leaves out (part of FY2027's 43,584) are missed and never marked removed. A `Contract Id` listed twice with
  different values fails the run. A row with a blank `Contract Id` is skipped and counted in `rows_skipped`: the
  formula's `SUBSTRING` gives nothing for a short raw id (2 of 35,620 rows on 2026-12-07, raw ids `73853` and
  `00000`).
- Payees go to people_index as `payment_payee` and `contract_payee`, with no `shared_key` (no vendor id is
  published); they join licenses and bids by `name_norm` only.

Oracle BI refuses a user agent without a browser product token, and the run fails with an error naming
`SOURCE_USER_AGENT`. Checked on the entry URL on 2026-12-07: the production value `Mozilla/5.0 (compatible;
MNdex/1.0; +<contact>)`, the local live check's, `Mozilla/5.0 (MNdex/1.0; +<contact>)`, the same with
`Gecko/20100101` and plain `MNdex/1.0 (+<contact>)` are all refused, while `MNdex/1.0 (+<contact>) Firefox/156.0`
and `MNdex/1.0 (+<contact>) Chrome/140.0` sign in. So `Mozilla/5.0` does not count; a `Firefox/` or `Chrome/` token
does. `src/ingest/fetch.ts` therefore appends ` Firefox/156.0` to `SOURCE_USER_AGENT` for this host only; on
2026-12-07 `Mozilla/5.0 (compatible; MNdex/1.0; +<contact>) Firefox/156.0` signed in and set `ORA_BIPS_NQID`. If
Oracle BI still refuses, the run fails with an error naming that token.
