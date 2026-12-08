# Mankato Building Permits

Created: 2026-12-06 · Last updated: 2026-12-06

Permits issued by the City of Mankato (Building Inspections), from the monthly "City of Mankato Building
Permits" PDF reports on the [Building Inspections](https://www.mankatomn.gov/Residents/Permit-and-License-Applications/Building-Inspections)
page. Registry entry: `mankato-permits`, status `needs-human`. The city's bids are `mankato-bids` (skipped).

## Access

The site is Granicus OpenCities behind Akamai. Plain HTTP gets 403 on every path, including `robots.txt`,
`sitemap.xml` and the PDFs, even with browser headers (as `mankato-bids` found). A Playwright browser reads
every page and downloads the PDFs with no challenge. A Worker sends plain HTTP, so nightly ingestion cannot
reach the reports until the city allowlists MNdex's user agent or sends the reports another way.
DECISION (`docs/progress.md`): status `needs-human`, not built, though the data is otherwise ready.

## Reports page

Document list "Building Permit Reports" with the current year's PDFs (2026: January to November) and a "Past
Reports" folder (`?FH_0=Folder_ffe7b5e0-223e-4b77-97b2-4c8e4704db40`) holding year folders 2025, 2021, 2020
and 2019; 2022 to 2024 are missing. Each year folder opens as `?FH_0=Folder_<guid>` (2025:
`Folder_94c17ddb-d42e-4051-baa2-32d949419529`, 12 PDFs); the page loads each folder's list with `POST
/ocapi/getdoc/folderlist` (captured, body not documented). Files are
`/files/<guid>/Permit-Report-<Month>-<YYYY>.pdf` (2026) or `/files/<guid>/<MM>-<YYYY>-Permit-Report.pdf`
(2025), so read the month from the file name.

## PDF format

November 2026: 327,668 bytes, 19 landscape pages, text with Flate streams, stamped "12/1/2026 10:02:37 AM"
(posted on the first working day of the next month).

- Pages 1 to 4, "City of Mankato Building Permits, For November 2026": per permit type (`Building
  (Non-Residential) - Alteration`, `Mechanical (Residential) - Change Out`, `Plumbing (Residential) - New`,
  ...), Permits Issued and Total Valuation for This Month, This Month Last Year, This Year to Date and Last
  Year to Date; a Total row (268 permits and $22,489,605.27 this month; 3,187 and $268,243,646.23 year to
  date); then "Percentage Online YTD" (73%), average review days and housing units YTD (351).
- From page 5, "Project Details": one row per permit and contractor, ending with "Total 22489605.27",
  total fees 199,440.64 and "276 Projects".

| Field | Type | Notes |
| ----- | ---- | ----- |
| Project # | text | `<TYPE>-<NNNN>-<YY>`: `BLDC` commercial building, `BLDR` residential building, `PLMR` residential plumbing, and so on; blank on the repeat row for a second contractor |
| Project Cost | money | `2,560,890.00`; blank on repeat rows; `0.00` for many trade permits |
| Project Type | text | Same type names as the summary |
| Contractor | text | Company or person as entered (`Weston Sandra` for an owner); no license number; placeholders like "To be determined upon award" occur |
| Project Site | text | Street address with optional suite; no city, ZIP or parcel |
| Issue Date | date | `MM/DD/YYYY` |
| Fee + Surcharge | money | Repeated on a second contractor's row |

Quirks: a permit with two contractors (general and electrical, owner and roofer) takes two rows, the second
without Project # or cost, so the parser carries the last Project # forward; 276 project rows for 268
permits in 2026-11.

## Terms

- Footer: "© 2026 City of Mankato, MN | Powered by Granicus". Its "Disclaimer & Copyright" and "Privacy
  Statement" links point to the home page, so there are no terms of use, reuse or bot clause.
- `robots.txt` (read in Playwright): `User-agent: *`, disallows only a disc golf page, staff directory and
  sandbox paths.

Result: `automation_allowed: unclear` (no terms, but Akamai blocks non-browser clients), `cost_model: free`.

## Volume and incremental fetch

- 268 permits in 2026-11 and 3,187 in 2026 through November: about 3,400 a year, every trade.
- Once reachable: monthly, list the reports page, fetch new PDFs, inflate the streams with
  `DecompressionStream('deflate')`, parse "Project Details" and upsert by Project # with content_hash;
  backfill 2025 and 2026, and 2019 to 2021 if wanted.

## Join keys

- Project # (the city's permit number).
- Project Site (street, no city) to `open-parcels` (Blue Earth County is not opted in, so no parcel match
  yet; Mankato also reaches into Nicollet County, also not opted in).
- Contractor name (no license number) to `dli-licenses` by normalized name.
