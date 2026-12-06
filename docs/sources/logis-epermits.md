# LOGIS ePermits

Created: 2026-12-06 · Last updated: 2026-12-06

LOGIS (Local Government Information Systems, a joint-powers IT cooperative) runs one ePermits site for its
member cities: `https://epermits.logis.org/`. Each city has its own pages under `?city=<code>`, and each has a
public permit search with no login, filterable by issued and applied date, with an "Export to Excel" button
that returns every matching permit as xlsx. Registry entry: `logis-epermits`.

| City | Code | Permit prefix |
| ---- | ---- | ------------- |
| Apple Valley | `av` | |
| Crystal | `cy` | |
| Eden Prairie | `ep` | |
| Edina | `ed` | `ED` |
| Farmington | `fa` | |
| Golden Valley | `gv` | |
| Le Sueur | `ls` | |
| Maple Grove | `mg` | `MG` |
| Minnetonka | `mi` | |
| Ramsey | `ra` | |
| Savage | `sa` | |
| South St. Paul | `ss` | |
| St. Louis Park | `sl` | |
| Waconia | `wa` | |
| White Bear Lake | `wb` | |

Searched on 2026-12-06, issued 2026-11-01 to 2026-11-30: Apple Valley 505, Crystal 220, Eden Prairie 499, Edina
601, Golden Valley 352, Le Sueur 6, Maple Grove 1,051, Minnetonka 694, Ramsey 232, Savage 121, South St. Paul 160,
St. Louis Park 745, Waconia 171, White Bear Lake 197: about 5,550 a month across 14 cities. Each search page
pre-fills its city prefix (`AV______`). Farmington's `search.aspx?city=fa` shows its home page instead: no public
search, so it is not ingested. History is deep: Maple Grove has 553 permits issued in 2010-01 and 14,516 in 2000.

## Terms

- `epermits.logis.org/robots.txt`: `User-agent: AhrefsBot` `Disallow: /`, then `User-agent: *` `Disallow: /`.
- ePermits has no terms of use. Its [privacy statement](https://epermits.logis.org/privacy.aspx?city=mg):
  "Under Minnesota law, all of the information that you provide for an on-line permit application is
  considered public and is available to anyone, except for ... your credit card".
- LOGIS site footer: "© Copyright 2026 LOGIS, Local Government Information Systems". No reuse or bot clause.
- City of Maple Grove: [Disclaimer](https://www.maplegrovemn.gov/125/Disclaimer) covers accuracy only;
  [copyright notices](https://www.maplegrovemn.gov/copyright): "All content © 2006-2026 Maple Grove, MN and its
  representatives. All rights reserved." Other member cities' terms are in their bids entries where they
  exist (`apple-valley-bids`, `eden-prairie-bids`, `edina-bids`, `minnetonka-bids`, `st-louis-park-bids`).

Result: `automation_allowed: unclear` (robots.txt disallows all, no terms), `cost_model: free`.

## Endpoints

| Endpoint | Use |
| -------- | --- |
| `GET https://epermits.logis.org/default.aspx` | City list |
| `GET https://epermits.logis.org/home.aspx?city=<code>` | City home |
| `GET https://epermits.logis.org/search.aspx?city=<code>` | Search form (ASP.NET WebForms with Telerik controls); gives `__VIEWSTATE`, `__EVENTVALIDATION` and the `epermits.sess` cookie |
| `POST https://epermits.logis.org/search.aspx?city=<code>` | Search (button `m$m$b$b$btnSearch=Search`) or export (image button) as a form postback |
| `GET https://epermits.logis.org/privacy.aspx?city=<code>` | Privacy statement |

The postback is `application/x-www-form-urlencoded` with every form field, including:

- `m$m$b$b$txtPermitNbr` (pre-filled with the prefix and underscores, `MG______`)
- `m$m$b$b$address$txtHouse`, `m$m$b$b$address$cboStreet`, `m$m$b$b$address$cboUnit`
- `m$m$b$b$cboContractor`, `m$m$b$b$cboPermitType`, `m$m$b$b$cboSubType`, `m$m$b$b$cboWorkType`
- `m$m$b$b$dpIssuedDateFrom` (`YYYY-MM-DD`) with `m$m$b$b$dpIssuedDateFrom$dateInput` (`M/D/YYYY`); same for
  `dpIssuedDateTo`, `dpAppliedDateFrom`, `dpAppliedDateTo`. The date pickers allow 1980-01-01 to 2099-12-30.
- Export: `m$m$b$b$grd$ctl00$ctl02$ctl00$btnExcel.x` and `.y` (it is an `<input type="image">`).

The results grid shows 10 rows a page ("1 to 10 of 1051"; "0 to 0 of 0" and "No records to display." when
empty). The export returns them all:
`Content-Type: application/vnd.openxmlformats-officedocument.spreadsheetml.sheet`,
`Content-Disposition: attachment;filename="Export.xlsx"` (95,861 bytes for 1,051 permits).

What the postbacks need (tested 2026-12-06 with in-page fetches):

- The search posts every form input with `__EVENTTARGET=m$m$b$b$btnSearch` (the Search button is an
  `<input type="button">` that calls `__doPostBack`). The date pickers read their value from the JSON in
  `m_m_b_b_dpIssuedDateFrom_dateInput_ClientState` (and `...To...`):
  `{"enabled":true,"emptyMessage":"","validationText":"2026-11-01-00-00-00","valueAsString":"2026-11-01-00-00-00","minDateStr":"1980-01-01-00-00-00","maxDateStr":"2099-12-31-00-00-00","lastSetTextBoxValue":"11/1/2026"}`.
  Without it the search ignores the dates and shows no grid.
- The export posts the results page's inputs plus `btnExcel.x`/`.y`. The results page leaves the client state
  blank, so the export must set the dates and client state again; otherwise it returns only the 10 rows on
  screen. Posting the export straight from the GET form returns the search page as HTML.

## Fields (Export.xlsx)

One sheet, row 1 the header, entries deflated (`DecompressionStream('deflate-raw')`), strings in
`xl/sharedStrings.xml`.

| Column | Header | Type | Notes |
| ------ | ------ | ----- | ----- |
| A | Permit # | string | City prefix + digits (`MG426381`, `ED233537`); unique per city |
| B | Permit Type | string | Building, Electrical, Mechanical, Plumbing, Fire, Sign, Public Works, Sewer & Water |
| C | Sub Type | string | Deck, Re-Roof, Water Heater, Commercial, ... |
| D | Work Type | string | New, Replace, Remodel, Repair, Add, ... |
| E | Description | string | Free-text scope |
| F | Address | string | Street only, mixed case (`10390 Ranier La N`); no city or zip |
| G | Contractor | string | Company; blank when the owner pulled the permit |
| H | ` Issued Date` | number | Excel serial day (leading space in the header) |
| I | Applied Date | number | Excel serial day |
| J | Final Date | number | Excel serial day, when finaled |
| K | Expiration Date | number | |
| L | Cancelled Date | number | |
| M | ePermit | string | `Y` when applied online |

The on-screen grid has one more column before Permit Type (`Inspections`), not in the export. No valuation,
fees, owner or parcel.

Counts: Maple Grove 1,051 permits issued in November 2026 (57 without a contractor, 242 already finaled);
Edina 601. About 600 to 1,000 a month for a large member city, so perhaps 6,000 to 10,000 a month across all
15. History depth not measured.

## Ingestion notes

- Built in `src/ingest/logis-epermits.ts`. Per window and city: GET the search page (viewstate and the
  `epermits.sess` cookie), POST the search, POST the export, check its row count against the search's total, and
  upsert by `<city code>:<Permit #>` with `content_hash`. The first load reads each city month by month from 12
  months back; later daily runs reread the last 60 days of issued permits in every city, so finals and
  cancellations update. Status: `cancelled` with a cancelled date, else `finaled` with a final date, else
  `issued`.
- Join keys: Address plus the city name to `metrogis-parcels` by normalized address (Hennepin, Dakota, Scott,
  Anoka, Ramsey, Carver; Le Sueur County has no parcels yet); Contractor to `dli-licenses` by normalized company name.
- Overlap: Apple Valley, Eden Prairie, Edina, Minnetonka and St. Louis Park permits come from here; check this
  entry before evaluating those cities' own permit pages.
