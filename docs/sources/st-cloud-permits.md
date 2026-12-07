# St. Cloud Building Permits

Created: 2026-12-06 · Last updated: 2026-12-06

Permits issued by the City of St. Cloud (Building Safety), from the monthly PDF reports on the
[Building Permit Reports](https://www.ci.stcloud.mn.us/812/Building-Permit-Reports) page, plus the live
Accela Citizen Access search. Registry entry: `st-cloud-permits`. The city's bids are `st-cloud-bids`.

- **Monthly report PDFs** (the ingestion source): every permit issued in the month, of every type, with
  contractor or business name, applied and issued dates and, for building permits, project valuation.
- **Accela Citizen Access** (`https://aca-prod.accela.com/scmn/`): the live permit system. Public record
  search with no login for Building, Report (enforcement), Licenses, Env Health, Fire, Engineering and
  Planning, plus property and licensee lookups. It is the same Accela product as `rochester-permits`
  (WebForms postback, CSV export), so it can later give daily status; not built in this source.

## Reports page

CivicPlus content page listing one PDF per month in the Document Center, April 2018 to November 2026, plus
Year-End PDFs for 2018 to 2025. Links are `/DocumentCenter/View/<id>/<Month-YYYY>` (also `Sept-2024`,
`Oct-2024`), some relative and some absolute on `ci.stcloud.mn.us`, often repeated in one list item; one
October 2022 link has a broken href beside a good one. November 2026 is
`/DocumentCenter/View/33323/November-2026`, stamped 12/1/2026 12:51:03 PM, so reports appear on the first
working day of the next month.

## PDF format

November 2026: 3,232,713 bytes, more than 40 landscape pages, text (one image, the logo; fonts and content
in compressed object streams). The reports are spreadsheets printed to PDF: every cell is centered across
and down in its row, so wrapped cells spread above and below the permit number's line, and two rows' lines
can sit less than a point apart. Ingestion places each string by its center (glyph widths) and each cell's
lines by their balance around a row's line.

- Pages 1 to 3: "City of St Cloud, MN / Building Permits - Summary / Issued Between 11/1/2026 and
  11/30/2026": Qty, Valuation and Fees Charged per permit type and subtype, with a GRAND TOTAL (457 permits,
  $33,372,691.00, $1,091,589.12).
- From page 4: one table per permit type (Commercial Building Permits, Commercial Demolition Permit,
  Commercial Electrical Permits, ... Residential Plumbing Permits, Sign Permit), rows sorted by project type
  then issue date.

Building tables: Permit Number, Site Address, Permit Type, Project Type, Project Scope, Permit Description,
BUSINESS NAME, Applied Date, Issued Date, Project Valuation.

Trade and demolition tables: Permit Number, Site Address, Permit Type, Project Type, Description, Contractor
Name, Applied Date, Issued Date.

| Field | Type | Notes |
| ----- | ---- | ----- |
| Permit Number | text | Prefix by type: `CBLD26-0146`, `DEMO26-0039`, `ELEC26-1774`, `PLMB26-1211`; a link to the Accela record |
| Site Address | text | Full address with city and ZIP (`1615 15 AVE SE, ST CLOUD, MN 56304`) |
| Permit Type | text | `Commercial Building Permit`, `Residential Electrical Permit`, ... |
| Project Type | text | `Commercial/Industrial`, `Multi-Family`, `New`, `Remodel`, `Other`, ... |
| Project Scope | text | Building tables only: `Addition`, `Alteration/Tenant Finish`, `New Building`, ... |
| Description | text | Free text; long values are clipped by the cell in the PDF |
| BUSINESS NAME / Contractor Name | text | Contractor company (no license number); may be blank for owner permits |
| Applied Date, Issued Date | date | `M/D/YYYY` |
| Project Valuation | money | Building tables only |

Quirks: text overflowing a cell is clipped in the rendered page, but the full string is in the content
stream; St. Cloud spans Stearns, Benton and Sherburne counties and the report has no county or parcel.

Each 2026 month is laid out by hand, so ingestion accepts what the 2026 reports show:

- Headings may wrap ("Permit / Number"), carry a stray space ("Permi t Type"), or be two headings in one
  string ("Project Type Project Scope", May 2026).
- Some tables keep the permit system's export headings (February 2026 pools: RECORD ID, ADDR FULL LINE#,
  RECORD TYPE, Pool Type, Project Types, DATE OPENED, DATE STATUS), and the Manufactured Homes table has
  Project Scope but no Project Type.
- Moving permits (March 2026) have From-Present and To-Proposed Location of Building and Classification of
  building; the To location is stored as the address and "Moved from <From>" as the description.
- Spreadsheet cells too narrow for their value print as `#######` (the value is lost; July 2026 has three
  such rows, two with no issue date), sometimes in one string with the next cells; `$ -` means zero.
- September 2026's three summary pages are `/Rotate 90`.
- The detail tables can list fewer permits than the summary's GRAND TOTAL (April 2026 543 of 544, October
  582 of 586; April has no Commercial Building table), never more.

Reports before 2026 differ further (2022: summary only; 2024 and 2025: "Issued Date Project Valuation" as one
heading, a "Spplied Date" typo, "Permit Subtype"), so ingestion starts at January 2026.

## Terms

- Site footer and [copyright page](https://www.ci.stcloud.mn.us/copyright): "All content © 2006-2026 St.
  Cloud, MN and its representatives. All rights reserved."
- [Disclaimer](https://www.ci.stcloud.mn.us/755/Disclaimer---Accuracy-of-Information): "the city does not
  guarantee the accuracy of the information provided on this site"; no reuse, bot or scraping clause.
- `robots.txt`: `User-agent: *` with `Crawl-delay: 10`, no rule on `/DocumentCenter/` or `/812/`; ClaudeBot
  is listed among AI crawlers in a separate group.
- Accela Citizen Access: not read for terms in this pass (Rochester's showed none).

Result: `automation_allowed: unclear` (all rights reserved, no reuse terms), `cost_model: free`.

## Volume and incremental fetch

- 457 permits issued in 2026-11 (trades dominate: 116 residential electrical, 94 residential HVAC, 83
  residential roofing/siding/windows). About 5,000 to 6,000 a year.
- 2026 so far: 5,527 permits in eleven reports (348 to 638 a month).
- Ingestion (`src/ingest/st-cloud-permits.ts`, daily): fetch the reports page, then each month from January
  2026 not yet loaded, oldest first, 10 seconds apart (the robots.txt crawl delay); read the detail tables
  and upsert by Permit Number with content_hash. The contractor is a `contractor` contact (role_raw is the
  table's heading, BUSINESS NAME or Contractor Name) and a `permit_contractor` people_index row. A month is
  read once, so later corrections to a posted report are not seen.
