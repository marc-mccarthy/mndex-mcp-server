# MnDOT Highway Construction Lettings

Created: 2026-12-06 · Last updated: 2026-12-06

The Minnesota Department of Transportation's bid letting site for trunk highway construction and maintenance
contracts: advertisements before a letting, apparent bid results right after, and an abstract for each
awarded contract with every bidder's total and unit prices. Registry entry: `mndot-lettings`. Local (state
aid) road contracts are in `connex`; MnDOT professional/technical solicitations are in `state-register`.

## Endpoints

Hub pages on `www.dot.state.mn.us/bidlet/`: `index.html`, `advertisements.html`, `postletting.html`,
`abstract.html`, `letdate.html` (current and future letting dates).

### Abstracts for awarded contracts (the ingestion source)

- `https://transport.dot.state.mn.us/PostLetting/Abstract.aspx`: ASP.NET WebForms search. Radio
  `ctl00$MainContent$rdAbstractSearch` picks By Letting Date (0), By Contract / SP Number (1) or By Job
  Description (2). By letting date: select `ctl00$MainContent$drpLettingYear` (1997 to 2027; a postback fills
  the dates), then `ctl00$MainContent$drpLettingMonth` (`All` or `MM/DD/YYYY`), then
  `ctl00$MainContent$btnByLettingYear` (`Go!`). Each step posts back `__VIEWSTATE`, `__EVENTVALIDATION` and
  `__VIEWSTATEGENERATOR`. The result grid `ctl00$MainContent$gvabstractMenu` shows 10 rows a page, paged by
  `__doPostBack('ctl00$MainContent$gvabstractMenu','Page$<n>')`.

  | Column | Type | Notes |
  | ------ | ---- | ----- |
  | Letting Date | date | `MM/DD/YYYY` |
  | View Abstract (CSV) | link | `abstractCSV.aspx?ContractId=<id>` |
  | Contract Id | text | `YY` + 4-digit sequence (`260124`) |
  | S.P Number | text | State project number (`5380-152`) |
  | District | text | MnDOT district (`Metro`, `Mankato`, `Bemidji`, `Baxter`, `Duluth`, ...) |
  | Posted Date | date | When the abstract was posted (about 4 weeks after the letting) |
  | Job Description | text | Project, federal project number, route, county, termini, work types, miles |

- `https://transport.dot.state.mn.us/PostLetting/abstractCSV.aspx?ContractId=<id>`: plain GET, no session or
  viewstate needed; `Application/x-csv; charset=utf-8`, CRLF lines. Three blocks separated by blank lines:
  1. Header: `Letting Date`, `Job Description`, `Contract Id`, `SP Number`, `District`, `County`.
  2. Items: `ContractId`, `SectionDescription` (`0001 -  SP 5380-152`, `0005 -  BRIDGE #53830`),
     `LineNumber`, `ItemNumber` (spec item `2021501/00010`), `ItemDescription`, `UnitPrice`, `Quantity`,
     `UnitName`, `Engineers (Unit Price)`, `Engineers (Extended Amount)`, then a `<Bidder> (Unit Price)` and
     `<Bidder> (Extension)` column pair per bidder, with `$` and left padding.
  3. Bidders: `Bidder Number` (10-digit, zero-padded MnDOT vendor number), `Bidder Name`, `Bidder Amount`,
     in ascending order of amount, so the first row is the low bidder.

  Sample: contract 260124 (SP 5380-152, TH 90 in Nobles County, letting 2026-11-04): 60,306 bytes, about 220
  item lines, 4 bidders from Redstone Construction, LLC at $15,749,334.65 to Kraemer North America, LLC at
  $18,358,017.20.
- `https://edocs-public.dot.state.mn.us/edocs_public/DMResultSet/UrlSearch?folderid=30998156&columns=DOCNUMBER,DOCNAME,WORKORD_NO,SP_NO_MULTI`:
  the same abstracts as PDFs in MnDOT's public eDocs (not used).

### Before and right after a letting

- `https://transport.dot.state.mn.us/PreLetting/advertisement.aspx`: advertised projects by letting date
  (`ctl00$MainContent$drpAdForCurLetting`). On 2026-12-06 it said "No Letting Scheduled...Please check back
  later", so its rows were not seen. Ads go up at least three weeks before a letting.
- 12-month tentative letting schedule: PDF `edocs-public.../download?docId=30785965` and Excel
  `.../download?docId=38929156` (excludes State Aid projects).
- Apparent bid results: eDocs folder `folderid=36618412`, one sub-folder per year (2023 `36618496`, 2024
  `38081986`, 2025 `38749730`, 2026 `39050927`), one document per letting.
- Also linked (not fetched): average bid prices (`folderid=28521650`), cost index (`folderid=28496665`),
  `/PostLetting/ItemsUsedForPastProjects.aspx`, `/Reference/refVendor.aspx` (vendor search),
  `/Reference/refProjectId.aspx`, `/Reference/refItem.aspx`, and `/bidlet/abstract-emergency.html`.

## Terms

- [Disclaimer and Legal](https://www.dot.state.mn.us/information/disclaimer.html): "The user accepts the data
  'as is' and assumes all risks associated with its use."; "Due to the dynamic nature of the Internet,
  resources that are free and publicly available one day may require a fee or restricted access the next".
  No clause on reuse, bots or scraping, and no public domain grant.
- `www.dot.state.mn.us/robots.txt`: `User-agent: *` / `Disallow: /Admin/`. `transport.dot.state.mn.us`
  has no robots.txt (404). No bot check: plain HTTP gets 200 on every URL above.

Result: `automation_allowed: unclear` (no reuse grant), `cost_model: free`.

## Volume and incremental fetch

- 2026: 21 lettings, 143 awarded contracts. Years back to 1997 are listed.
- Weekly: post back the current year's list with `All`, page through it, and fetch the CSV for each Contract
  Id not yet stored (or whose Posted Date changed); upsert one contract row, its bidders and, if wanted, its
  items, with content_hash. About 150 CSVs a year, 60 KB each; backfill a few years at about 150 fetches a
  tick.

## Join keys

- Contract Id, SP number (also on MnDOT construction pages and federal project numbers in the description).
- Bidder Number (MnDOT vendor number) and Bidder Name to `dli-licenses` and businesses by normalized name.
- County (header block) and District; no parcel or address.
