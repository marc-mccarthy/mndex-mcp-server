# MnDOT Highway Construction Lettings

Created: 2026-12-06 · Last updated: 2026-12-07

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
  `__doPostBack('ctl00$MainContent$gvabstractMenu','Page$<n>')`, and ends with "Total number of record(s) found
  = <n>". Below it, `ctl00$MainContent$drpPage` ("Record Per page": 10, 50, 100, All = `20000`) posts back to
  show every row on one page.

  Plain HTTP, as ingestion runs it (checked 2026-12-06): GET the page; POST its hidden fields with
  `rdAbstractSearch=0`, `drpLettingYear=<year>` and `__EVENTTARGET=ctl00$MainContent$drpLettingYear`; POST the
  new hidden fields with `drpLettingMonth=0` (All) and `btnByLettingYear=Go!`; then, when the total is over 10,
  POST with `drpPage=20000` and `__EVENTTARGET=ctl00$MainContent$drpPage`. To a non-browser User-Agent ASP.NET
  serves its "downlevel" page: no `__EVENTTARGET` hidden field and no `onchange` postback scripts, but the server
  still honors `__EVENTTARGET` in the POST. The load balancer sets a `TS…` cookie, so ingestion keeps a cookie
  jar. Years with no letting (2027 on 2026-12-06, and 1997) answer with no grid. Raw samples:
  `abstract-search.html` and `abstract-list-2026-all.html` (143 rows).

  | Column | Type | Notes |
  | ------ | ---- | ----- |
  | Letting Date | date | `MM/DD/YYYY`; `MM-DD-YY` in most 2015 rows and every year before |
  | View Abstract (CSV) | link | `abstractCSV.aspx?ContractId=<id>` |
  | Contract Id | text | `YY` + 4-digit sequence (`260124`) |
  | S.P Number | text | State project number (`5380-152`) |
  | District | text | MnDOT district (`Metro`, `Mankato`, `Bemidji`, `Baxter`, `Duluth`, ...); a padded number before 2016 |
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

  Only letting years from 2016 have CSVs. For every older contract tried (2015 and before: 150187, 150004,
  140001, 100013, 050013, 20100008), MnDOT's firewall answers HTTP 200 with a `text/html` "Request Rejected"
  page ("The requested URL was rejected. Please consult with your administrator."), in a browser too.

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

- 2026: 21 lettings, 143 awarded contracts. Years back to 1997 are listed; with a CSV from 2016: 2016 167,
  2017 201, 2020 172, 2022 149, 2024 156, 2025 136, so about 1,750 contracts.
- `src/ingest/mndot-lettings.ts`, weekly: post back each letting year's list (All dates, All rows), newest year
  first, and fetch the CSV for each Contract Id not yet stored or whose Posted Date changed; upsert one
  opportunity, one award (the low bidder) and its bidders, with content_hash. The first load reads every year
  from 2016, at most 150 CSVs a tick, resuming at the year it stopped in; later runs read last year and on.
  Line items are not stored. A contract missing from a list is left as it is: abstracts are not withdrawn.
- The server closes kept-alive connections after a number of requests, and a Worker's next request on such a
  connection fails with "Network connection lost." (the 13th request of a run, then about every 25th, on
  2026-12-07). `src/ingest/fetch.ts` sends a request that drops before any answer once more, at least 2 seconds
  later, which got every CSV.

## Join keys

- Contract Id, SP number (also on MnDOT construction pages and federal project numbers in the description).
- Bidder Number (MnDOT vendor number) and Bidder Name to `dli-licenses` and businesses by normalized name.
- County (header block) and District; no parcel or address.
