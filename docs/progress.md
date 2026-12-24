# Progress

Created: 2026-12-06 · Last updated: 2026-12-10

Append-only log of discovery work (`docs/discovery-prompt.md`): timestamp, part, what was done, what's next.

- 2026-12-06, Part 0: reset the repo copied from the Legal App MCP Server to a MNdex skeleton (Cloudflare
  Worker, D1 binding `DB`, `mndex_status`, vitest tests, Wrangler config builder). Next: Part 1, starting with Open
  Parcels in Minnesota.

PART 0 COMPLETE

- 2026-12-06, Part 1 discovery: `open-parcels` verified. ArcGIS FeatureServer, 2,714,537 parcels in 60 counties
  (all 7 metro), quarterly, terms allow any use (MnGeo disclaimer). Stored (owner names feed people_index).
  Captured the Hub page, saved samples and a synthetic fixture, started `sources/registry.yaml` and
  `docs/coverage.md`. Next: MetroGIS Regional Parcel Dataset.
- DECISION: discovery caches raw fetches under `.cache/<source_id>/` (gitignored); only small samples go to
  `samples/`.
- 2026-12-06, Part 1 discovery: `metrogis-parcels` verified. 1,152,206 parcel points in the 7 metro counties,
  public domain, quarterly, fresher than open-parcels for metro.
- DECISION: metro parcels come from `metrogis-parcels`, the other 53 counties from `open-parcels`, so each
  `state_pin` has one source. Next: DLI license/registration export.
- 2026-12-06, Part 1 discovery: `dli-licenses` verified. 12 nightly per-trade CSVs, 282,618 licenses, one
  shared header, public domain. iMS lookup needs a login, so no search API. Next: Office of State Procurement
  solicitations.
- DECISION: ingest the per-trade CSVs, not the zip, so the Worker needs no zip reader.
- 2026-12-06, Part 1 discovery: `osp-solicitations` needs-human. Goods/services and P/T posting lists are public
  Drupal pages (about 60 open postings), but robots.txt disallows all and a ShieldSquare hCaptcha blocks
  non-browser clients. Captured in Playwright with samples and a fixture; access-options row added. Next:
  QuestCDN (state construction plan room, also used by many cities and counties), then county bid portals.
- DECISION: no Worker ingestion for sources behind a bot check or captcha; MNdex does not evade bot protection.
  Such sources get status needs-human and an access-options row.
- 2026-12-06, Part 1 discovery: `questcdn` needs-human. Hubexo's terms ban robots and scraping, so its plan
  rooms (state construction bids, many local owners) are never fetched; access-options row added. Next: Hennepin
  County bids and permits, then the other metro counties.
- 2026-12-06, Part 1 discovery: `hennepin-procureware` needs-human. 217 construction/transportation bids with
  awardees behind a public Kendo grid, but robots.txt disallows all and the grid JSON returns 403 to non-browser
  clients. Captured in Playwright with a sample and fixture; access-options row added. Next: Hennepin's
  PeopleSoft Supplier Portal (goods and services bids), then Ramsey, Dakota, Anoka, Washington, Scott, Carver.
- 2026-12-06, Part 1 discovery: `hennepin-supplier-portal` verified. PeopleSoft guest pages (HTML and form
  POSTs) read with plain HTTP, no bot check, no robots.txt: about 6 open goods, services and grant events, and
  an event search over 876 awarded events. No awardee names or amounts for guests. No terms page, only an
  "All rights reserved" footer, so automation_allowed unclear; access-options row added. Next: Ramsey County
  bids, then Dakota, Anoka, Washington, Scott, Carver.
- 2026-12-06, Part 1 discovery: `demandstar` needs-human. Ramsey County posts most solicitations on DemandStar,
  whose terms ban robots, scraping and commercial data aggregation, so it is never fetched; access-options row
  added. Next: Ramsey County's own "Open opportunities" pages, then Dakota, Anoka, Washington, Scott, Carver.
- 2026-12-06, Part 1 discovery: `ramsey-county-opportunities` verified, priority 3. Next.js `/_next/data/` JSON
  over Drupal, plain HTTP works: 2 open and 6 closed solicitations (mostly social services), due dates in prose,
  no awardees. No reuse terms, so automation_allowed unclear; access-options row added. Next: Dakota County
  bids, then Anoka, Washington, Scott, Carver.
- 2026-12-06, Part 1 discovery: `dakota-county-bids` verified, priority 2. Adobe Experience Manager pages with
  `.model.json` exports under `/content/mndakotacountywebsite/us/en/main/`, plain HTTP: 11 open requests
  (services, parks restoration, IT, facilities hardware), due dates in prose without a year, no archive or
  awardees. Construction and transportation bids are on QuestCDN (never fetched). Terms require only lawful use
  with a copyright footer and no reuse grant, so automation_allowed unclear; access-options row added. Next:
  Anoka County bids, then Washington, Scott, Carver.
- 2026-12-06, Part 1 discovery: `anoka-county-bids` verified, priority 1. CivicPlus HTML pages, plain HTTP:
  10 current solicitations, 34 awarded ones with awardee and amount (the first metro county source with
  awards), and highway bid openings. Documents are on Public Purchase and QuestCDN. Footer "All rights
  reserved" and no other terms, so automation_allowed unclear; access-options row added. Next: Public Purchase
  (its user agreement bans robots), then Washington, Scott, Carver.
- 2026-12-06, Part 1 discovery: `public-purchase` needs-human. Its user agreement bans robots and charging
  others for bid notices taken from the site, so it is never fetched; access-options row added. Added the
  Dakota and Anoka plan rooms to `docs/sources/questcdn.md`. Next: Washington County bids, then Scott, Carver.
- 2026-12-06, Part 1 discovery: `washington-county-bids` verified, priority 1. CivicPlus Bids module, plain
  HTTP: 7 open and 810 total bids since 2012 (Public Works construction, services, auction notices), with
  publication and closing dates and documents, no awardees. "All rights reserved" footer, and robots.txt
  disallows `/bids.aspx` for named AI crawlers, so automation_allowed unclear; access-options row added. Next:
  Scott County bids, then Carver.
- 2026-12-06, Part 1 discovery: `scott-county-bids` needs-human. The county's CivicPlus site is behind a
  Cloudflare firewall: plain HTTP and headless Chrome get 403, and Playwright loaded the home page once, then
  got "You are unable to access civicplus.io" on `/bids.aspx` and every other page, so no terms, samples or
  fixture. Bid aggregators show construction bids go through BidVault. Access-options row added. Next: Carver
  County bids.
- 2026-12-06, Part 1 discovery: `carver-county-bids` needs-human, priority 1. Granicus OpenCities RFP list:
  0 open and about 60 archived bids since 2022 (mostly road, bridge and parks construction), no awardees.
  Akamai returns 403 to plain HTTP and headless Chrome, so it was read in Playwright (samples and fixture
  saved); robots.txt allows the pages and there are no reuse terms. Access-options row added. Plans and bids
  for Carver (and likely Scott) go through RTVision Connex/OneOffice with bidVAULT. Next: Connex
  (`connex.rtvision.com/contracts/out-for-bid`, may list many Minnesota owners), then the 20 largest cities.
- 2026-12-06, Part 1 discovery: `connex` verified, priority 1. RTVision's Connex contract board and each
  agency's OneOffice public tables, plain HTTP JSON (HTTP QUERY method), no bot check or robots.txt, terms only
  disclaim liability. 5,416 Minnesota awarded contracts since 2007 from 114 counties and cities (Scott, Carver,
  Hennepin, Ramsey, Dakota, Anoka, Rochester, Duluth, Bloomington and more), with awarded contractor and
  address, plan holders, bid openings and major items. Fixed the tracker to accept `QUERY` rows.
- DECISION: from Connex plan holders, store company names only (what the contract page shows), not the
  contact emails and phones the API also returns; HARD RULE 6 limits person data to what sources publish for
  display, and the safest reading leaves out hidden contact fields.
- Next: city bid portals for the 20 largest cities (Minneapolis, St. Paul, Rochester, Duluth, Bloomington
  first), then building-permit portals.
- NEEDS-HUMAN: `pnpm typecheck:tests` was refused by this session's permissions after the tracker `QUERY` fix
  (149d6d3); `pnpm test tests/tracker.test.ts` (15 passed) and `pnpm lint` passed. Run the typecheck once.
- 2026-12-06, Part 1 discovery: `minneapolis-bids` verified, priority 1. eSupplier (PeopleSoft) public event
  list: 25 open bids and RFPs, read only through Playwright because a Cloudflare challenge returns 403 to plain
  HTTP and headless Chrome, and the "Go to Event" postback got 403 too, so no event detail. The city site (plain
  HTTP) has an upcoming-events list (23) and bid tabulation PDFs (35, about 3 months) with every bidder and
  total by event id. Terms forbid reuse without written consent; eSupplier robots.txt disallows all, so
  automation_allowed unclear; access-options row added. Next: St. Paul bids, then Rochester, Duluth,
  Bloomington.
- 2026-12-06, Part 1 discovery: `saint-paul-bids` verified, priority 1. Supplier Portal at stpaulbids.com
  (Infor CloudSuite FSM) for the City and Saint Paul Regional Water Services: anonymous JSON lists of open events
  (5), all events (about 1,800 numbers), events with plan holders and bid tabulations (about 7 a month), plus
  event summary, attachments and plan holders with awarded status; tabulation PDFs list every bidder with address
  and "as read" amount. Plain HTTP works after following the stpaulbids.com SSO redirect with a cookie jar. No
  copyright, reuse or bot terms and no robots.txt on the portal, so automation_allowed unclear; cost_model free;
  access-options row added. Plan-holder sample trimmed to company, supplier id and awarded status.
- DECISION: added `cost_model` to every registry entry (FOR EACH SOURCE step 3): `free` for every entry with
  `cost: free` (no fee, plan or key seen), `unclear` for `questcdn`, `demandstar` and `public-purchase`, whose
  commercial license cost is unknown and never asked for. Their status is already needs-human.
- Next: Rochester bids, then Duluth, Bloomington and the rest of the 20 largest cities, then building-permit
  portals.
- 2026-12-06, Part 1 discovery: `rochester-bids` verified, priority 2. The city's GovStack page lists active
  RFPs and RFQs in an accordion (1 on 2026-12-06, an RFQ due 2026-10-21 and still listed), with PDF links and
  prose dates, no bid numbers and no awards. Electronic bids go through UCCS bidVAULT (login-only, never used);
  Public Works contracts and 359 awards are already in `connex`, airport plans on QuestCDN. Footer copyright
  and no terms of use, so automation_allowed unclear; cost_model free; access-options row added. Next: Duluth
  bids, then Bloomington and the rest of the 20 largest cities, then building-permit portals.
- 2026-12-06, Part 1 discovery: `duluth-bids` needs-human, priority 1. One Umbraco page lists 3 current and
  about 607 archived bids and RFPs since 2019, each with its PDFs, including 317 bid summaries that name every
  bidder and price. Plain HTTP, no robots.txt, no bot clause; full packages are on Bid Express (free account,
  never used). The disclaimers page says "Commercial use of the materials is prohibited without the written
  permission of the City of Duluth", so cost_model non-commercial-only; captured, sampled and fixture written
  so it can be built once permission is given; access-options row added.
- DECISION: `duluth-bids` is non-commercial-only and out of the build, because its terms ban commercial use
  by name. `minneapolis-bids` stays verified with automation_allowed unclear: its terms ban reuse without
  consent in general rather than commercial use, which the cost step leaves to automation_allowed. The owner
  may want to treat both the same; both have access-options rows.
- Next: Bloomington bids, then the rest of the 20 largest cities, then building-permit portals.
- 2026-12-06, Part 1 discovery: `bloomington-bids` verified, priority 1. Drupal page with 5 open bids
  (title, description, deadline, project number) and 3 recently closed titles, plain HTTP; no awards (road and
  utility awards are in `connex`). Footer "All Rights Reserved" and no terms of use, so automation_allowed
  unclear; cost_model free; access-options row added.
- 2026-12-06, Part 1 discovery: `bids-and-tenders` needs-human. Bloomington's documents portal; its Terms of
  Service ban automated extraction for commercial purposes ("screen scraping"), so only robots.txt was fetched
  and the terms were read through a web fetch of bidsandtenders.com. Access-options row added.
- Next: the rest of the 20 largest cities (Brooklyn Park, Plymouth, Woodbury, Maple Grove, Lakeville, Blaine,
  St. Cloud, Eagan, Burnsville, Eden Prairie, Coon Rapids, Apple Valley, Edina, Minnetonka, St. Louis Park,
  Mankato), then building-permit portals.
- 2026-12-06, Part 1 discovery: `brooklyn-park-bids` verified, priority 2. WordPress page with a small
  "Other projects" table (name, closing date, PDF links; 3 rows, all closed but still listed), readable as JSON
  through the WordPress REST API with a `modified` time. Construction bids sit behind a QuestCDN button
  (group 7073, added to the questcdn plan-room list; never fetched) and 33 awards are in `connex`. Terms ban
  reuse without written consent but say nothing on bots, so automation_allowed unclear, as for Minneapolis;
  cost_model free; access-options row added. Next: Plymouth, then the rest of the largest cities.
- 2026-12-06, Part 1 discovery: `plymouth-bids` needs-human, priority 2. Granicus GovAccess "Projects Out To
  Bid" page: an "Open for Bidding" accordion (1 project with plan set and addendum PDFs, no due date or number)
  and a QuestCDN button (provider 7545, added to the plan-room list; never fetched). Akamai returns 403 to plain
  HTTP, robots.txt included; read and captured in a Playwright browser. No reuse or bot terms, so
  automation_allowed unclear; cost_model free; needs-human for allowlisting, as for Carver County.
  Access-options row added. Next: Woodbury, Maple Grove, Lakeville, Blaine, St. Cloud, Eagan, Burnsville,
  Eden Prairie, Coon Rapids, Apple Valley, Edina, Minnetonka, St. Louis Park, Mankato; then building permits.
- 2026-12-06, Part 1 discovery: `woodbury-bids` skipped. CivicPlus site behind Cloudflare (403 to plain HTTP
  and headless Chrome; a Playwright browser works). The Bids module is off (`/bids.aspx` is the custom 404),
  Doing Business has no bids link, and site searches find only scattered RFP PDFs; construction bids went
  through QuestCDN per a 2020 notice. Next: Maple Grove, Lakeville, Blaine, St. Cloud, Eagan, Burnsville,
  Eden Prairie, Coon Rapids, Apple Valley, Edina, Minnetonka, St. Louis Park, Mankato; then building permits.
- 2026-12-06, Part 1 discovery: `maple-grove-bids` verified, priority 1. CivicPlus Bids module over plain
  HTTP, same markup as Washington County: 3 open and 20 in all (24-15 to 26-21). Awarded bids name the awardee
  and often list every bidder with amount in the description. Plans and plan holders on QuestCDN. Footer "All
  rights reserved" and robots.txt disallows `/bids.aspx` for named AI crawlers, so automation_allowed unclear;
  cost_model free; access-options row added. Next: Lakeville, Blaine, St. Cloud, Eagan, Burnsville, Eden
  Prairie, Coon Rapids, Apple Valley, Edina, Minnetonka, St. Louis Park, Mankato; then building permits.
- 2026-12-06, Part 1 discovery: `lakeville-bids` verified, priority 3. CivicPlus Bids module, same markup as
  Maple Grove plus a Bid Number row, but nearly unused: 0 open, 2 closed Public Works bids in 2026. The city's
  67 road and utility awards are in `connex`. Same terms and robots.txt as Maple Grove, so automation_allowed
  unclear; cost_model free; access-options row added. Next: Blaine, St. Cloud, Eagan, Burnsville, Eden
  Prairie, Coon Rapids, Apple Valley, Edina, Minnetonka, St. Louis Park, Mankato; then building permits.
- 2026-12-06, Part 1 discovery: `blaine-bids` verified, priority 3. CivicPlus Bids module over plain HTTP, same
  markup as Maple Grove plus Bid Recipient, Publication Information, Fee and Plan & Spec rows: 0 open, 6 in all
  since Nov 2024, mostly service RFPs and EDA programs. The one Public Works bid names its QuestCDN Bid ID; the
  city's QuestCDN group is unknown (QuestCDN never fetched). No Blaine awards in `connex`. Same terms and
  robots.txt as Maple Grove, so automation_allowed unclear; cost_model free; access-options row added. Next:
  St. Cloud, Eagan, Burnsville, Eden Prairie, Coon Rapids, Apple Valley, Edina, Minnetonka, St. Louis Park,
  Mankato; then building permits.
- 2026-12-06, Part 1 discovery: `st-cloud-bids` verified, priority 2. CivicPlus Bids module over plain HTTP,
  same markup as Maple Grove: 0 open, 311 in all since 2012 (latest closed 12/4/2026), 1 marked Awarded with no
  awardee named. 33 bids carry their QuestCDN project number as `Bid No.`, a join key to the city's QuestCDN
  plan room (group 7707, added to the plan-room list; never fetched). Footer "All rights reserved", no reuse or
  bot clause, robots.txt disallows `/bids.aspx` for named AI crawlers, so automation_allowed unclear; cost_model
  free; access-options row added. Next: Eagan, Burnsville, Eden Prairie, Coon Rapids, Apple Valley, Edina,
  Minnetonka, St. Louis Park, Mankato; then building permits.
- 2026-12-06, Part 1 discovery: `eagan-bids` verified, priority 2, record_type contract_award. Joomla page
  `/rfp`: 9 recent Public Works awards, each naming the awardee and base-bid amount, linking an Ad for Bid PDF
  (items, QuestCDN number, deadline); RFPs when posted (none now). Open bids are only on QuestCDN (provider
  7193, added to the plan-room list; never fetched). No terms beyond a copyright footer; robots.txt disallows
  `/images/` where the PDFs live, so automation_allowed unclear; cost_model free; access-options row added.
  Next: Burnsville, Eden Prairie, Coon Rapids, Apple Valley, Edina, Minnetonka, St. Louis Park, Mankato; then
  building permits.
- 2026-12-06, Part 1 discovery: `burnsville-bids` verified, priority 3. CivicPlus content page (the Bids module
  is off): 6 open park playground RFPs as Document Center PDF links with project number and title, and a
  QuestCDN link for construction bids (provider 7093, added to the plan-room list; never fetched). No dates or
  awards on the page; Burnsville's 37 awards are in `connex`. Copyright footer only, so automation_allowed
  unclear; cost_model free; access-options row added. Next: Eden Prairie, Coon Rapids, Apple Valley, Edina,
  Minnetonka, St. Louis Park, Mankato; then building permits.
- 2026-12-06, Part 1 discovery: `eden-prairie-bids` skipped. Granicus GovAccess site behind Akamai (403 to plain
  HTTP; a Playwright browser works). The Engineering "Bid Requests" page is one paragraph linking the city's
  QuestCDN plan room (provider 5167361, group 1081, added to the plan-room list; never fetched); web searches
  found no city RFP listing, and `connex` has no Eden Prairie awards. Next: Coon Rapids, Apple Valley, Edina,
  Minnetonka, St. Louis Park, Mankato; then building permits.
- 2026-12-06, Part 1 discovery: `coon-rapids-bids` verified, priority 3. CivicPlus content page over plain HTTP
  whose server-rendered News Flash widget lists Requests for Proposals/Quotations: empty on 2026-12-06, a few a
  year (Aging In Place RFP, July 2026, as a Document Center PDF). Construction bids go to QuestCDN (group 7163,
  added to the plan-room list; never fetched). Copyright footer only, robots.txt allows the page, so
  automation_allowed unclear; cost_model free; access-options row added.
  DECISION: verified with 0 open items, as for `lakeville-bids`; the fixture follows the CivicPlus News Flash
  item shape, which was not seen live here. Next: Apple Valley, Edina, Minnetonka, St. Louis Park, Mankato;
  then building permits.
- 2026-12-06, Part 1 discovery: `apple-valley-bids` verified, priority 2. CivicPlus Bids module over plain
  HTTP, same markup as Maple Grove plus a Bid Number row: 2 open (one a standing notice) and 14 in all since
  2022. Descriptions hold the full Advertisement for Bids with the QuestCDN project number; no awardees.
  Copyright footer and robots.txt as Maple Grove, so automation_allowed unclear; cost_model free;
  access-options row added. Next: Edina, Minnetonka, St. Louis Park, Mankato; then building permits.
- 2026-12-06, Part 1 discovery: `edina-bids` skipped. Cloudflare returns 403 to plain HTTP and headless Chrome;
  in a Playwright browser `/bids.aspx` lands on the city's QuestCDN plan room (group 7223, added to the plan-room
  list). That redirect loaded one QuestCDN posting page by accident; nothing from it was saved, and the
  `questcdn` notes say so. RFPs appear only as Document Center PDFs found by web search, with no listing page.
  robots.txt disallows `/bids.aspx` for named AI crawlers, so automation_allowed unclear; access-options row
  added. DECISION: from now on, check a city's bids URL for a QuestCDN redirect with a no-follow HEAD request
  before opening it in a browser. Next: Minnetonka, St. Louis Park, Mankato; then building permits.
- 2026-12-06, Part 1 discovery: `minnetonka-bids` verified, priority 2. Granicus content page behind Akamai (403
  to plain HTTP; a Playwright browser works) whose "Active Bids" accordion holds each open bid's full
  Advertisement for Bids: city project number, bid number, deadline, quantities table and QuestCDN document
  number. Empty on 2026-12-06; the item shape comes from the 2026-03-14 Wayback Machine copy (2 bids). No terms
  of use or copyright notice, robots.txt allows the page, so automation_allowed unclear; cost_model free;
  access-options row added. Next: St. Louis Park, Mankato; then building permits.
- 2026-12-06, Part 1 discovery: `st-louis-park-bids` verified, priority 2. Granicus OpenCities Legal Notices page
  behind Akamai (403 to plain HTTP for the page and PDFs; a Playwright browser reads both): one table of 42
  notices from May 28 to Dec. 3, 2026, 7 of them bid ads or RFPs, each with date, title and a PDF. Specs and bid
  tabulations are in the city's OneOffice/BidVAULT plan room (not evaluated). Copyright footer, no reuse terms,
  robots.txt allows the page, so automation_allowed unclear; cost_model free; access-options row added.
  BLOCKED: st-louis-park-bids PDF sample: the PDF loads in the browser (200, 158,285 bytes), but decoding it
  out of the session needs `base64 -D`, which this run's permissions refuse ("requires approval"). Next:
  Mankato; then building permits.
- 2026-12-06, Part 1 discovery: `mankato-bids` skipped. Granicus OpenCities site behind Akamai (403 to plain HTTP
  and to curl with browser headers; headless Chrome and a Playwright browser work). The "Bids and Requests for
  Proposals" page lists nothing: one link to the city's QuestCDN plan room (group 7383, added to the plan-room
  list; never fetched) and an unfilled "INSERT BIDS TABLE" placeholder. RFPs appear only as PDFs in City Council
  agenda packets (public.destinyhosted.com, not evaluated). No terms: the footer's "Disclaimer & Copyright" link
  goes to the home page; robots.txt allows the page. access-options row added. No sample saved: the page has no
  bid data, and saving its HTML from the browser needs a decode step this run cannot use. This finishes the
  largest-city bid pages on the list. Next: building permits (metro counties and the largest cities).
- 2026-12-06, Part 1 discovery: `minneapolis-permits` verified, priority 1. The City's CCS_Permits ArcGIS
  FeatureServer (CC0, no auth, 2000 per page): 402,744 building, plumbing, mechanical and wrecking permits
  issued 2016-12-01 to 2026-12-04, republished daily. Each has the permit number, type, status, value, fees, scope,
  issue and completion dates, the applicant (usually the contractor) and the owner. APN is the Hennepin PID: 3 of 3
  checked matched `metrogis-parcels` with the same address. OBJECTID is not stable, so key by permitNumber;
  incremental by date window plus active statuses, with a monthly full pass. automation_allowed yes; cost_model
  free. Next: St. Paul permits, then the other largest cities and the metro counties.
- 2026-12-06, Part 1 discovery: `saint-paul-permits` verified, priority 1, and `saint-paul-permits-open-data`
  verified, priority 2. The city's public-domain ArcGIS permit layer (317,968 permits with contractor names) stops
  at 2025-06-30, when PAULIE (Tyler EnerGov Self Service) replaced AMANDA. PAULIE's public search is JSON over
  POST with tenant headers and no login: 1,366,218 permits from 1999 to today, 100 per page, sortable by issue
  date; permitdetail adds value and scope, contacts add applicant, contractor company and stated owner. Ramsey
  PINs: 3 of 3 matched `metrogis-parcels`. PAULIE has no terms, so automation_allowed unclear; access-options row
  added. DECISION: two entries, so the frozen layer loads ten years of contractor history in 160 requests and
  PAULIE is read only from 2025-07 on. PAULIE also lists inspections, code cases and licenses: revisit for
  inspections and Part 2. Next: Rochester, Duluth, Bloomington and the other largest cities' permits, then
  the metro counties.
- 2026-12-06, Part 1 discovery: `rochester-permits` verified, priority 1. No open-data permit layer. The city
  posts a Detail Report Spreadsheet (xlsx) of issued permits each month in its Laserfiche WebLink repository,
  listed by a JSON folder service and downloaded by docid with plain HTTP and no session: about 1,400 permits a
  month (1,384 in 2026-09), each with type, issue date, 6-digit parcel, address, value, scope, contractor
  (company, contact, address) and owner. xlsx back to at least 2018 (older years are xls or PDF); latest is
  2026.09. The 6-digit parcel is the tail of the Olmsted county_pin: 4 of 4 had one match in `open-parcels`.
  Accela Citizen Access (aca-prod.accela.com/ROCHESTER) adds applications and current status through a
  WebForms date-range search with a CSV export. No terms anywhere, so automation_allowed unclear;
  access-options row added. DECISION: one entry with the spreadsheets as the ingest route and Accela as a
  later status add-on; xlsx is read in the Worker with DecompressionStream('deflate-raw') (checked in a
  browser), and the xls years are skipped. Next: Duluth, Bloomington and the other largest cities' permits,
  then the metro counties.
- 2026-12-06, Part 1 discovery: `duluth-permits` needs-human, priority 1. ePlace is Tyler EnerGov Self Service,
  the same JSON search as `saint-paul-permits`, reachable with tenant headers and no login: 242,998 permits
  (the date filter in the replayed body seems ignored), newest issued 2026-12-04, with St. Louis County parcel
  numbers. No open-data layer or report download. The city's Disclaimers forbid commercial use without written
  permission (as for `duluth-bids`), so cost_model non-commercial-only; captured and sampled, access-options
  row added. Next: Bloomington and the other largest cities' permits, then the metro counties.
- 2026-12-06, Part 1 discovery: `bloomington-permits` verified, priority 2. The CityView permit portal
  (permits.bloomingtonmn.gov/prodportal) shows a CAPTCHA before every search, so it is recorded and not used.
  The city posts a "Building Permits Issued" xlsx each month on its Building and Inspections reports page: 71
  files from 2021-01 to 2026-11, plain HTTP, about 150 building permits a month (147 in 2026-11) with permit
  number, issue date, tenant, address, scope and valuation, but no contractor, owner, parcel or status. Same
  layout 2021 to 2026, read in a browser with DecompressionStream('deflate-raw'). Copyright footer, no terms,
  robots.txt allows the files, so automation_allowed unclear; cost_model free; access-options row added.
  Next: Plymouth, Brooklyn Park, Maple Grove and the other largest cities' permits, then the metro counties.
- 2026-12-06, Part 1 discovery: `brooklyn-park-permits` verified, priority 1. The city posts two monthly PDF
  reports (January 2025 to November 2026, September 2026 missing): a Permit Valuation Report with permit
  number, status, created date, Issued To (usually the contractor company), address, fees, square footage and
  improvement value (181 permits, $2.9 million in 2026-11), and a Permit Event Report with issue date and scope
  comment. Both are SQL Server Reporting Services text PDFs (FlateDecode, WinAnsi plus one Identity-H font with
  ToUnicode), readable in a Worker. The Tyler New World eSuite public search caps a type search at 100 permits,
  oldest first, so it cannot list new permits. Terms ban reuse without written consent but have no bot clause,
  so automation_allowed unclear, as for `brooklyn-park-bids`; cost_model free; access-options row added.
  Next: Plymouth, Maple Grove and the other largest cities' permits, then the metro counties.
- 2026-12-06, Part 1 discovery: `bsa-online` needs-human, priority 1 (Plymouth permits). Plymouth's only public
  permit record is BS&A Online (uid 2691), whose terms forbid "scripts, bots, automated processes ... to scrape
  data" and commercial use without BS&A's written consent, so automation_allowed no; fetched only robots.txt,
  the Plymouth home page and the terms page, with no capture or sample. The city site has no permit report or
  open-data layer. Entry made per platform, like `questcdn`, since other cities may use BS&A; access-options
  row added. Next: Maple Grove and the other largest cities' permits (check each for BS&A first), then the
  metro counties.
- 2026-12-06, Part 1 discovery: `logis-epermits` verified, priority 1 (Maple Grove permits, and 14 more LOGIS
  member cities: Apple Valley, Crystal, Eden Prairie, Edina, Farmington, Golden Valley, Le Sueur, Minnetonka,
  Ramsey, Savage, South St. Paul, St. Louis Park, Waconia, White Bear Lake). One ASP.NET site with a public
  search by issued or applied date and an Export to Excel postback that returns every match as xlsx: 1,051
  Maple Grove permits issued in 2026-11 in one 96 KB file, every trade, with contractor, description, address
  and issued, applied, final, expiration and cancelled dates; no value, owner or parcel. Edina's search works
  the same (601 in 2026-11); the other 13 were not searched. robots.txt disallows all and there are no terms,
  so automation_allowed unclear; cost_model free; access-options row added. DECISION: one platform entry, not
  one per city. `captures/maple-grove-permits/` (an early capture under a city id, untracked) is superseded
  by `captures/logis-epermits/` and not committed; the owner can delete it. Next: Woodbury, Lakeville,
  Blaine, St. Cloud, Eagan, Burnsville, Coon Rapids permits (check each for LOGIS or BS&A first), then the
  metro counties.
- 2026-12-06, Part 1 discovery: `woodbury-permits` needs-human, priority 2. The city's CivicPlus site now
  blocks MNdex everywhere: curl and WebFetch get 403 on robots.txt, the permit page, disclaimer and copyright;
  Playwright loaded the home page once, then the Building Permits page (/1346/Building-Permits-Inspections)
  returned a Cloudflare 403. Terms unread, permit portal unidentified (third-party guides say Tyler EnerGov).
  No capture or sample; access-options row added. Next: Lakeville, Blaine, St. Cloud, Eagan, Burnsville,
  Coon Rapids permits (check each for LOGIS or BS&A first), then the metro counties.
- 2026-12-06, Part 1 discovery: `lakeville-permits` skipped. Lakeville takes permits in BS&A Online (uid
  3059), so per-permit records fall under `bsa-online` (terms ban bots; never fetched); its registry entry,
  coverage and access-options row now name Lakeville. The city's own Month and Year to Date Permit Reports
  (15 PDFs since 2025-09) are totals by permit type only: 711 permits and $19.7 million value in 2026-11, no
  permit numbers, addresses or contractors. Next: Blaine, St. Cloud, Eagan, Burnsville, Coon Rapids permits
  (check each for LOGIS or BS&A first), then the metro counties.
- 2026-12-06, Part 1 discovery: `blaine-permits` verified, priority 1. Blaine runs iMS (Intuitive Municipal
  Solutions) with a Guest sign-in: a permit search by Issued Date (and 27 other criteria) whose Download
  posts to Find3Export and redirects to a CSV of every match. Works over plain HTTP with a cookie jar. 433
  permits issued in 2026-11, 340 in 2020-01, with permit number, type, subtype, milestone, address,
  applicant (usually the contractor) and description; no issue date in the CSV, so ingestion searches one
  day at a time. No iMS terms, robots.txt 404, city footer "All rights reserved", so automation_allowed
  unclear; cost_model free; access-options row added. Next: St. Cloud, Eagan, Burnsville, Coon Rapids
  permits (check each for LOGIS, BS&A or iMS first), then the metro counties.
- 2026-12-06, Part 1 discovery: `st-cloud-permits` verified, priority 1. Building Safety posts a PDF per month
  (since at least 2022, plus year-end PDFs): a summary by permit type, then one table per type listing every
  permit issued with number, address, project type, description, contractor or business name, applied and
  issued dates, and valuation for building permits. 457 permits in 2026-11. Text PDF with compressed object
  streams; extraction not tried yet. Accela Citizen Access (agency scmn) has a no-login record search, like
  `rochester-permits`. CivicPlus "All rights reserved" footer, no bot clause, so automation_allowed unclear;
  cost_model free; access-options row added. Next: Eagan, Burnsville, Coon Rapids permits (check each for
  LOGIS, BS&A, iMS or a report page first), then the metro counties.
- 2026-12-06, Part 1 discovery: `eagan-permits` needs-human, priority 2. Eagan runs permits in LAMA
  (eagan.onlama.com), whose home page offers public permit search and Open Data report downloads, but
  /Dashboard.aspx and /AdvancedSearch.aspx return a Cloudflare 403 challenge to plain HTTP and Playwright.
  No terms; the managed robots.txt disallows ClaudeBot. No capture or sample; access-options row added.
  Next: Burnsville, Coon Rapids permits (check each for LOGIS, BS&A, iMS, LAMA or a report page first), then
  the metro counties.
- 2026-12-06, Part 1 discovery: `burnsville-permits` verified, priority 2. The Permit Reports page posts a
  one-page PDF per month since 2024-01 (older by data request) listing commercial building permits only:
  record number (OpenGov `BCOM-YY-n`), issue date, address, construction type, description, contractor and
  valuation. 14 permits in 2026-11, 11 in 2024-01; residential and trade permits are not reported. The
  OpenGov Citizen Services search (no login) runs Cloudflare Turnstile, which failed with 401 in Playwright,
  so it is not used. No reuse terms (copyright page covers only the CMS), robots.txt does not block the
  reports, so automation_allowed unclear; cost_model free; access-options row added. Next: Coon Rapids
  permits (check for LOGIS, BS&A, iMS, LAMA, OpenGov or a report page first), then the metro counties.
- 2026-12-06, Part 1 discovery: Coon Rapids permits evaluated, no new entry. The Building Inspections page
  sends every permit type to BS&A Online (uid 3100, never fetched; terms ban bots), and the city site has no
  permit report, list or open-data layer (sitemap, Reports & News and Annual Report pages checked).
  DECISION: no `coon-rapids-permits` entry, since there is nothing city-side to evaluate; Coon Rapids is
  added to `bsa-online` (registry, source doc, catalog, access-options) and to coverage. Next: the remaining
  20-largest cities without a permits entry (check coverage.md), then the metro county permit and
  inspection sources.
- 2026-12-06, Part 1 discovery: `mankato-permits` needs-human, priority 2. The Building Inspections page
  posts a monthly "City of Mankato Building Permits" PDF (2026 January to November, plus year folders 2025,
  2021, 2020, 2019; 2022-2024 missing): totals by permit type for the month and year to date, then Project
  Details with every permit's number, cost, type, contractor, address, issue date and fees. 268 permits in
  2026-11, 3,187 in 2026 through November. No terms; robots.txt allows it. Akamai returns 403 to all plain
  HTTP (curl with browser headers too) while a Playwright browser downloads the PDFs. DECISION:
  needs-human rather than verified, because the Worker's plain fetch would get the same 403 and MNdex does
  not evade bot protection; sample and fixture saved so it can be built once the city allowlists MNdex or
  sends the reports. access-options row added. Next: every city in the coverage table now has a permits
  entry; evaluate the remaining 20-largest cities not yet in coverage.md (Maplewood, Shakopee, Richfield,
  Roseville, Cottage Grove, Inver Grove Heights, Andover, Brooklyn Center, Savage, Fridley, Oakdale, Chaska,
  Ramsey, Prior Lake, Winona, Owatonna; check population ranks first), then the metro county permit and
  inspection sources.
- 2026-12-06, Part 1 discovery: `state-register` verified, priority 1 (a starting source not yet
  evaluated). The mn.gov register page, its archive list and RSS sit behind the ShieldSquare bot check (one
  200, then 302s to validate.perfdrive.com; headless Chrome got the captcha). The Revisor index
  (revisor.mn.gov/state_register/<vol>/) lists every issue, and /<vol>/<n>/ 302s to the issue PDF on
  mn.gov/admin/assets/, which answers plain HTTP with ETag. Issue 51:22 (2026-11-30): 5 State Contracts and
  5 Non-State bid notices (MAC calls for bids with contract and QuestCDN numbers, a watershed district RFQ,
  a CM-at-risk RFQ, Commerce P/T RFPs); sample transcribed from the PDF pages, fixture added. Public domain
  claim but "Copyright and access restrictions apply" and an issue copyright line, so automation_allowed
  unclear; single issues are free, cost_model free; access-options row added. Next: Public Notice
  Minnesota (read its terms first), then Moorhead (about the 21st largest city, ahead of Mankato) bids
  and permits, then MnDOT lettings, Metropolitan Council bids, and the metro county permit and inspection
  sources.
- 2026-12-06, Part 1 discovery: DECISION: `captures/maple-grove-permits/` (untracked, 2026-12-06 12:09) is
  an earlier session's capture of epermits.logis.org before Maple Grove permits became `logis-epermits`;
  it is left untracked and uncommitted, since no `maple-grove-permits` entry exists.
- 2026-12-06, Part 1 discovery: `public-notice-mn` needs-human, priority 1. The MNA terms grant only
  "personal, non-commercial use" and forbid putting the content "in any database, compilation, archive or
  cache"; robots.txt disallows ClaudeBot and other AI crawlers. automation_allowed no, cost_model
  non-commercial-only. Only robots.txt, the home page and the terms were fetched; no capture, sample or
  fixture. access-options row added. Next: Moorhead bids and permits, then MnDOT lettings, Metropolitan
  Council bids, and the metro county permit and inspection sources.
- 2026-12-06, Part 1 discovery: `mndot-lettings` verified, priority 1, record_type contract_award. The
  Abstract.aspx WebForms search (year, then date or All, then Go, 10 rows a page) lists 143 awarded 2026
  contracts from 21 lettings back to 1997; abstractCSV.aspx?ContractId= is a plain GET with the header,
  every bid item with the engineer's and each bidder's unit prices, and the bidders (MnDOT vendor number,
  name, total) low bidder first. Sample: 260124 (TH 90, Nobles County, 4 bidders). The advertisement page
  had no letting scheduled. MnDOT's disclaimer has no reuse grant, so automation_allowed unclear;
  cost_model free; access-options row added. DECISION: evaluated MnDOT lettings before Moorhead, since
  statewide highway awards are worth more to the Part 1 audience than one city. Next: Moorhead bids and
  permits, then Metropolitan Council bids, and the metro county permit and inspection sources.
- 2026-12-06, Part 1 discovery: `moorhead-permits` verified, priority 2, and `moorhead-bids` verified,
  priority 3. GovStack site, plain HTTP works, whole site CC BY-SA 3.0 (commercial use allowed; share-alike
  waiver "by requesting permission"), robots.txt allows; automation_allowed yes, cost_model free,
  access-options row for the waiver. Permits: no online portal; a monthly Building & Housing Update post
  links a year-to-date New Homes PDF (61 permits in 2026 to October, each with permit number, builder,
  address, Clay County parcel 58.NNN.NNNN, legal and valuation) and a BPV PDF of monthly totals (2,615
  permits of every trade). Bids: engineering construction bids are on QuestCDN group 7465; other RFPs are
  news posts in an Open RFPs feed, none open, deleted after closing (shape from a Wayback copy). DECISION:
  did not accept the moorheadproperty.org disclaimer (per-property permit history), as clicking "Yes" is
  agreeing to terms (HARD RULE 3). Next: Metropolitan Council bids, then the metro county permit and
  inspection sources, then the remaining 20-largest cities not in coverage.md.
- 2026-12-06, Part 1 discovery: `metro-council-bids` needs-human, priority 1. Contracting Opportunities has
  three tables (RFP/IFB, MCUB Select, small contracts under $175,000): 12 open on 2026-12-06 with division,
  contract number, title, issue and due dates and type; each number links a PDF Advertisement for Bids with
  bid opening, project and QuestCDN numbers, scope and county. No awards. Cloudflare 403s plain HTTP on the
  page and PDFs; headless Chrome and Playwright pass. Terms have no reuse or bot clause; robots.txt content
  signals ai-train=no, use=reference and names AI crawlers. DECISION: needs-human like `mankato-permits`,
  since a Worker fetch would get the 403; sample and fixture saved; access-options row added. Council
  Invoice Payments noted as a Part 2 lead. Next: the metro county permit and inspection sources (Hennepin,
  Ramsey, Dakota, Anoka, Washington, Scott, Carver), then the remaining 20-largest cities not in
  coverage.md.
- 2026-12-06, Part 1 discovery: `minneapolis-food-inspections` verified, priority 2. ArcGIS FeatureServer
  Food_Inspections (CC0, no auth, maxRecordCount 16000): 46,296 rows, one per violation plus a header row
  per inspection (ViolationIDNumber -1) with the score, about 7,500 inspections from 2023-01-03 to
  2026-12-03, republished weekly on Fridays. Carries the Hennepin PID (APN) and the city food license
  number, so property_profile can join it to parcels and permits. Stored: weekly 60-day window plus a monthly
  full pass for removed_at. Hennepin County and MDH inspect the suburbs and publish no data. Next: the metro
  county permit and inspection sources (Hennepin, Ramsey, Dakota, Anoka, Washington, Scott, Carver), then the
  remaining 20-largest cities not in coverage.md.
- 2026-12-06, Part 1 discovery: `hennepin-septic` verified, priority 3. Hennepin County issues no building
  permits (all its land is in cities) and publishes no food, pool or lodging inspection results. Its Natural
  Resources map serves Septic Sites (5,972, with Hennepin PID and address) and Septic Permits (2,412, permit
  number with year and city code, undocumented type code, no dates or installer) from an ArcGIS MapServer.
  robots.txt disallows all and the app says "All Rights Reserved" with no reuse grant, so automation_allowed
  unclear; access-options row added. Permit PDFs 404. Next: Ramsey, Dakota, Anoka, Washington, Scott and
  Carver county permits and inspections, then the remaining 20-largest cities not in coverage.md.
- 2026-12-06, Part 1 discovery: `ramsey-county-inspections` skipped. Saint Paul - Ramsey County Public Health
  licenses and inspects food, pools and lodging in every Ramsey city but Saint Paul and Maplewood, and
  publishes no results (reports on request or at its offices); the county open data Hub has only parcels,
  structures, survey and boundary layers, and no county building or septic permit data was found. A data
  request is out of scope; access-options row added. Next: Scott and Carver (county building permits in
  townships), then Dakota, Anoka and Washington, then the remaining 20-largest cities not in coverage.md.
- 2026-12-06, Part 1 discovery: `scott-county-permits` and `carver-county-permits` needs-human, priority 3.
  Both counties issue building permits only in their townships; the cities issue their own. Scott's permit
  pages (found through its site search in Playwright) return a Cloudflare 403, its ePermit portal needs an
  account, and its GIS server has no permit service. Carver's site returns an Akamai 403 and no public permit
  list was found; its OneGov portal is for highway permits only. access-options rows added. Next: Dakota,
  Anoka and Washington county permits and inspections, then the remaining 20-largest cities not in
  coverage.md.
- 2026-12-06, Part 1 discovery: `washington-county-septic` needs-human (septic records only in a RTVision
  OneGov portal that needs an account to search; captured the landing page), `dakota-county-permits` and
  `anoka-county-inspections` skipped (no permit or inspection data published; records only by request; Anoka
  issues no permits at all). None of the three publishes food inspection results. access-options rows added.
  This finishes the 7 metro counties for permits and inspections: only `hennepin-septic` is usable. Next: the
  remaining 20-largest cities not in coverage.md (Shakopee, Maplewood, Richfield, Cottage Grove, Roseville,
  Inver Grove Heights, Andover, Brooklyn Center, Savage, Fridley, Oakdale, Chaska, Ramsey, Prior Lake,
  Shoreview, Winona, Owatonna, Austin, Elk River, Rosemount, Hastings, Faribault), checking the 20 largest
  first.
- 2026-12-06, Part 1 discovery: `anoka-hennepin-schools-bids` needs-human, priority 2. The district's
  Procurement page (Finalsite) lists requests for quotes, bids, proposals and information by title and post
  link; 6 open bids on 2026-12-06 (HVAC, skylights, serving equipment, E-Rate, food). Cloudflare 403s plain
  HTTP and headless Chrome; Playwright read the list once and was challenged on a post. DECISION:
  needs-human like `metro-council-bids`. No awards published. Sample from the Playwright snapshot; fixture
  and access-options row added. Next: Minneapolis Public Schools (procurement.mpls.k12.mn.us) and Saint Paul
  Public Schools (spps.org advertised bids, GetAll), then the cities past the 20 largest (Shakopee,
  Maplewood, Richfield, Cottage Grove, Roseville), then Part 1's docs/schema/normalized.md and
  docs/tool-ideas.md, which do not exist yet.
- 2026-12-06, Part 1 discovery: `mpls-schools-bids` needs-human, priority 2. procurement.mpls.k12.mn.us
  redirects to the Finalsite Procurement page on mpschools.org, whose Open Bids and Proposals list had 5
  items on 2026-12-06 (four FY 2027 roofing replacements numbered OP27-27xx, and RFP 27-02 cloud ERP), each
  with document links. Both hosts give a Cloudflare 403 challenge to plain HTTP and headless Chrome;
  Playwright read the list once and was challenged on a post. No site terms; robots.txt allows the page.
  No awards published. Sample from the Playwright snapshot; fixture and access-options row added. Next:
  Saint Paul Public Schools (spps.org advertised bids, GetAll), then the cities past the 20 largest
  (Shakopee, Maplewood, Richfield, Cottage Grove, Roseville), then Part 1's docs/schema/normalized.md and
  docs/tool-ideas.md.
- 2026-12-06, Part 1 discovery: `spps-bids` verified, priority 2. The spps.org Advertised Bids and RFPs page
  is behind Cloudflare, but Playwright showed it embeds a GetAll (Integratise) iframe,
  `erfp.integratise.com/getall/agency_specific_open.asp?c=Saint Paul Public Schools ISD 625`, which plain
  HTTP reads: one table of number, type, buyer, synopsis, closing and pre-bid date. 3 rows on 2026-12-06
  (two FY 2027 facilities solicitations and a stale 2023 ITB). Row links go to a GetAll sign-up form; no
  awards. No terms found, so automation_allowed unclear; access-options row added. Next: the cities past
  the 20 largest (Shakopee, Maplewood, Richfield, Cottage Grove, Roseville), then Part 1's
  docs/schema/normalized.md and docs/tool-ideas.md.
- 2026-12-06, Part 1 discovery: `shakopee-permits` verified, priority 2, and `shakopee-bids` verified,
  priority 3. Shakopee's ePortal is Tyler EnerGov (tenant ShakopeeMNProd); the Saint Paul search, detail and
  contacts bodies work unchanged: 135,866 permits, every trade, listed the day after issue, with Scott PIN (5 of
  5 matched metrogis-parcels), job value, contractor and owner. The city's Revize bid page lists 2 postings
  (both closed 2026-02) with QuestCDN numbers; no awards. No terms and no robots.txt on either host, so
  automation_allowed unclear; access-options rows added. DECISION: left the untracked
  `captures/maple-grove-permits/` (an earlier session's capture of the LOGIS city list, superseded by
  `captures/logis-epermits/`) in place; unattended rules forbid cleaning it. Next: Maplewood, Richfield,
  Cottage Grove, Roseville, then Part 1's docs/schema/normalized.md and docs/tool-ideas.md.
- 2026-12-06, Part 1 discovery: `maplewood-permits` verified, priority 2. maplewoodmn.gov/ACA redirects to
  Accela Citizen Access (aca-prod.accela.com/maplewood); its Building search needs no login (Playwright: more
  than 100 records opened since 2026-11-01, numbers reach BLD-26-03194) and each record's CapDetail page
  answers plain HTTP with licensed professional, owner, job value and 12-digit Ramsey PIN (the one checked
  matched metrogis-parcels with the same owner). The Download results click saved no file in Playwright; the
  same Accela export worked for Rochester. City copyright "All rights reserved", no reuse clause, so
  automation_allowed unclear; access-options row added. Next: Maplewood bids (CivicPlus bids.aspx), then
  Richfield, Cottage Grove, Roseville, then Part 1's docs/schema/normalized.md and docs/tool-ideas.md.
- 2026-12-06, Part 1 discovery: `maplewood-bids` skipped, priority 3. The CivicPlus Bids page at
  maplewoodmn.gov/bids.aspx answers plain HTTP but lists no postings, and its Closed/Awarded/Cancelled
  view is empty too. The city takes construction bids online through QuestCDN (2026 Maplewood Street
  Improvements, City Project 25-21, bids due 2026-04-28), so `questcdn` is the route. Page samples and
  capture saved; no fixture. Next: Richfield, Cottage Grove, Roseville, then Part 1's
  docs/schema/normalized.md and docs/tool-ideas.md.
- 2026-12-06, Part 1 discovery: `richfield-permits` needs-human, priority 2, and `richfield-bids` skipped.
  Richfield's site moved to CivicPlus (old Revize permit URLs are 404). Permits are in Citizenserve
  (installation 420), where every page first serves an invisible reCAPTCHA v3 check; Playwright passed it,
  then the www4 app host timed out. DECISION: no route past a CAPTCHA, so needs-human with a request for a
  permit export (access-options row added). The city's "Projects for Bid" link (/773) redirects to a
  QuestCDN page: curl followed it once before the redirect was known, nothing saved, no further fetches
  (HARD RULE 2). The CivicPlus bid list is empty. Next: Cottage Grove, Roseville, then Part 1's
  docs/schema/normalized.md and docs/tool-ideas.md.
- 2026-12-06, Part 1 discovery: `cottage-grove-permits` verified, priority 3 (history only), and
  `cottage-grove-bids` skipped. The city takes every permit in Tyler EnerGov (tenant CottageGroveMNProd, same API
  as Shakopee), but the public search stops in 2023: 71,976 permits, 55 applied for since 2023-01-01 and 1 since
  2024-01-01, while the city's Permit History page says to email the Building Division for history. Permits carry
  the 13-digit Washington PIN (1 of 1 matched metrogis-parcels), value and contractor. EnerGov host robots.txt
  disallows all; no terms clause, so automation_allowed unclear; access-options row asks for a recurring export.
  DECISION: verified as a one-time history load for property_profile, not new-permit alerts. The CivicPlus bid
  list has 2 RFPs, both closed in 2023; construction bids go through QuestCDN. Next: Roseville, then Part 1's
  docs/schema/normalized.md and docs/tool-ideas.md.
- 2026-12-06, Part 1 discovery: `roseville-permits` verified, priority 2, and `roseville-bids` skipped. The
  city's /ePermits link redirects to Accela Citizen Access (ROSEVILLE_MN); its Building Records search needs no
  login and listed records opened that day. Detail pages (plain HTTP) carry applicant, licensed professional
  with a DLI license number (`BC781275`, `EA757365`: exact join to dli-licenses), owner, valuation and the
  12-digit Ramsey PIN (1 of 1 matched metrogis-parcels by address; the permit owner differed from the county's).
  About 6,300 records a year, electrical included. The CSV export gave no file in Playwright, as with
  Maplewood. No terms clause, so automation_allowed unclear; access-options row added. Bids: four free-text
  RFQ pages; Engineering bids go to ConneX MN, already in `connex` (64 Roseville awards). Next: the 20 largest
  cities are all evaluated; Part 1's docs/schema/normalized.md and docs/tool-ideas.md.
- 2026-12-06, Part 1 discovery: wrote `docs/schema/normalized.md` for Part 1: provenance columns, parcels,
  parcel_sales, licenses, license_events, opportunities, contract_awards, award_bidders, permits,
  permit_contacts, inspections, inspection_violations, people_index, agencies, ingest_state and live_cache,
  with a mapping for every verified Part 1 source, join keys and expected match rates. All Part 1 sources are
  stored. Size estimate about 4.6 GB, so one D1 database; parcels move to their own binding first if later
  parts pass 7 GB. Next: docs/tool-ideas.md for Part 1.
- 2026-12-06, Part 1 discovery: wrote `docs/tool-ideas.md` with the 10 Part 1 tools, ranked: new_bids,
  search_bids, license_changes, contractor_profile, property_profile, new_permits, lookup_license,
  contract_awards_for, person_records, inspection_history. Every Part 1 registry entry has a final status, the
  20 largest cities and the 7 metro counties are evaluated, and the schema maps every verified source. Next:
  Part 1 build, starting with the schema migrations.

PART 1 DISCOVERY COMPLETE
- 2026-12-06, Part 1 build: schema chunk. Six migrations (`0001_core` to `0006_people_index`) create every table
  in docs/schema/normalized.md; `tests/d1.ts` applies them to `node:sqlite` behind a D1-shaped wrapper
  (`createTestDb()`); `tests/migrations.test.ts` (24 tests) passes. Verifier: pre-test FAIL then PASS (sale key,
  batch meta, enum tests fixed), post-test PASS. Formatted 7 discovery fixtures so `pnpm lint` passes. Next:
  ingestion, starting with `dli-licenses`.
- NEEDS-HUMAN: `pnpm typecheck:tests` is refused by this session's permissions ("This command requires
  approval"); run it once and allow it for `pnpm discover` sessions.
- NEEDS-HUMAN: apply `migrations/` to the remote D1 database (`wrangler d1 migrations apply`) before deploying.
- 2026-12-06, Part 1 build: `dli-licenses` ingestion chunk, with the shared ingest code it needs. `src/ingest/`
  holds the hourly scheduler (`runIngest`: due sources oldest first, 10 minutes and 900 D1 queries a tick, cursor
  in `ingest_state`), a paced fetch, a streaming CSV parser and the normalizers. `dli-licenses` reads the 12
  per-trade CSVs in 100-row batches, resumes from file and row offset, skips files whose ETag is unchanged, writes
  license_events (none on the first load) and people_index, and marks rows missing from a full pass removed.
  `scheduled()` is in `src/worker.ts`; `scripts/wrangler.mjs` adds the `0 * * * *` cron and the
  `SOURCE_REQUEST_DELAY_MS` and `SOURCE_USER_AGENT` vars (`app.prod.env`); `mndex_status` reports each source's state.
  54 tests pass; 100% coverage of the new code; lint and `pnpm typecheck` clean. Verifier: pre-test FAIL
  (enforcement event stored "1.0", fixed) then PASS, post-test PASS. Next: `metrogis-parcels` ingestion.
- DECISION: a `db.batch()` is counted as one D1 query against the per-tick budget, as DATA DESIGN 5 says; a
  verifier could not confirm how Cloudflare counts batch statements. If production shows "Too many API
  requests by single Worker invocation", lower `TICK_QUERIES` in `src/ingest/scheduler.ts` or `CHUNK_ROWS`.
- DECISION: an unknown DLI status, holder kind, date or flag stops the source with a named error in
  `ingest_state.last_error` (shown by `mndex_status`) instead of guessing a value.
- NEEDS-HUMAN: fill `SOURCE_USER_AGENT` in the MNdex 1Password item (e.g. `MNdex/0.1 (+<your contact>)`);
  `pnpm worker:deploy` refuses while it is empty.
- 2026-12-06, Part 1 build: `metrogis-parcels` ingestion chunk. `src/ingest/metrogis-parcels.ts` runs weekly: a
  statistics query (count, max `EXP_DATE`, max `OBJECTID` per county; checked live once) fingerprints the layer,
  and only a new fingerprint starts a full pass over the aggregate points layer, pages of 1,000 by `OBJECTID`,
  batches of 160 parcels, resumed from the last `OBJECTID` across ticks. Rows go to parcels (centroid from the
  point, sales after today dropped), parcel_sales and people_index (owner and taxpayer, `state_pin` as shared
  key, `business` by suffix else `unknown`); parcels the pass missed are marked removed. `normalize.ts` gains
  `normalizeAddress` (USPS forms, `|CITY`) and `isBusinessName`. 31 tests pass; 100% coverage of the new code;
  lint and `pnpm typecheck` clean; `pnpm typecheck:tests` still refused (NEEDS-HUMAN above). Verifier: pre-test
  FAIL (format, more-pages flag, zero house number: fixed) then PASS, post-test PASS. Next: `open-parcels`
  ingestion for the 53 non-metro counties.
- DECISION: metrogis-parcels pages the whole aggregate layer by `OBJECTID` rather than one county at a time
  (registry first said per county): one cursor, same rows, and county OBJECTIDs are contiguous blocks anyway.
- DECISION: rejected a verifier finding that people_index rows lose `first_seen_at` when a parcel changes or
  returns: docs/schema/normalized.md (people_index) says "Rows are rewritten with their record", as
  src/ingest/dli-licenses.ts does.
- 2026-12-06, Part 1 build: `open-parcels` ingestion chunk. The ArcGIS GAC parcel reader moved from
  `metrogis-parcels.ts` to `src/ingest/parcel-layer.ts` (`parcelLayerSource`); both parcel sources are now
  configs of it. `src/ingest/open-parcels.ts` reads MnGeo's layer weekly through `co_code NOT IN` the 7 metro
  FIPS (53 counties, about 1.56 million rows; checked live once), with lowercase fields, centroids
  (`returnCentroid`) and the compiler's zero-filled fields (tax_year, year_built, fin_sq_ft, num_units,
  sale_value) read as unknown. Most counties publish no `exp_date`, so their `source_as_of` is null. 23 tests
  pass; 100% coverage of the parcel files; lint and `pnpm typecheck` clean; `pnpm typecheck:tests` still
  refused (NEEDS-HUMAN above). Verifier: pre-test PASS (one note, fixed: keep metrogis fingerprint keys
  unchanged), post-test PASS. Next: Part 1 bid sources' ingestion, starting with `state-register` or `osp-solicitations`.
- 2026-12-06, Part 1 build: `connex` ingestion chunk (taken before `state-register`, whose PDF text extraction in a
  Worker is still untried, and `osp-solicitations`, which is needs-human). `src/ingest/connex.ts` runs daily: it
  reads the out-for-bid, upcoming and awarded lists with plain GET (one page each; checked live: same totals as
  the browser's QUERY, POST is 404), keeps Minnesota rows, marks contracts gone from every list removed (and
  awards gone from the awarded list, with their people_index rows), then fetches the detail of new, returned,
  open or moved contracts, at most 400 a tick, resuming the pass from `passStartedAt`. Awarded contracts add two
  OneOffice calls (contract, then organization) for the awardee; people_index gets an `awardee` row with
  `shared_key` `connex:<contractor id>`. `normalize.ts` gains `agencyId` and `centralDate`. 35 tests pass; 100%
  coverage of connex, normalize and scheduler; lint and `pnpm typecheck` clean; `pnpm typecheck:tests` still
  refused (NEEDS-HUMAN above). Verifier: pre-test PASS (notes fixed: endpoint tables now show GET, a test for the
  contractor id fallback), post-test PASS. Next: another bid source (`saint-paul-bids`, `minneapolis-bids` or
  `hennepin-supplier-portal`), or `state-register` once its PDF extraction is tried.
- DECISION: fixtures/connex.json was corrected to the real API shapes in samples/connex/ (detail wrapped in
  `data`, `type` an object, `workTypes` a list of `{workType}` objects, addresses as objects); the discovery
  fixture had flattened them.
- DECISION: Connex upcoming contracts are stored with status `unknown` and `status_raw` `upcoming`, since the
  opportunities status enum has no "planned" value; tools can filter on `status_raw`.
- DECISION: kept two verifier notes as accepted risks: one contract whose detail or OneOffice call keeps failing
  stops the connex pass with a named error in `ingest_state.last_error` (explicit errors over skipping), and an
  awarded contract with neither an award date nor an awardee is not rechecked for an awardee.
- 2026-12-06, Part 1 build: `minneapolis-permits` ingestion chunk. `src/ingest/minneapolis-permits.ts` runs daily
  over the CCS Permits ArcGIS layer: it skips the day when the layer's `dataLastEditDate` has not moved, else reads
  permits issued or completed in the last 14 days plus every active one (26,041 rows; filter checked live once);
  every 30 days, and on the first load, it reads all 402,744 permits and marks the ones the pass missed removed.
  Both page by keyset on `permitNumber` (checked live), 1,000 rows a page and batches of 100 permits, resumed
  across ticks. Rows go to permits (Central dates, `state_pin` from the 13-digit APN), permit_contacts (applicant,
  owner) and people_index (`permit_applicant`, `permit_owner`). 18 tests pass; 100% coverage of the new file and
  the scheduler; lint and `pnpm typecheck` clean; `pnpm typecheck:tests` still refused (NEEDS-HUMAN above).
  Verifier: pre-test FAIL (coverage gaps, raw applicant name missing from the hash: fixed), FAIL (no-contact
  path untested: fixed), FAIL (format only: fixed by `biome check --write`, confirmed by `pnpm lint`), post-test
  PASS. Next: `saint-paul-permits` or another priority-1 permit source, or a bid source.
- DECISION: the third pre-test review of `minneapolis-permits` failed only on line width, which `pnpm lint`
  (VERIFICATION step 4) checks; after `biome check --write` it passed, so the chunk went on to the checks and the
  post-test review instead of being committed as blocked.
- DECISION: `minneapolis-permits` stores the applicant as `contractor_name` (the source has no contractor field
  and the applicant is usually the contractor) unless its normalized name equals the owner's, and maps statuses
  it does not know to `other` with the source's value in `status_raw`, since the permits enum has that value.
- 2026-12-06, Part 1 build: `saint-paul-permits-open-data` ingestion chunk. `src/ingest/saint-paul-permits-open-data.ts`
  runs quarterly over the frozen Saint Paul Approved Building Permits layer: it skips the run when the layer's
  `dataLastEditDate` has not moved (1751374384984, 2025-07-01, checked live), else reads all 317,968 permits (all
  `PERMITNUMBER`s distinct, checked live) by keyset on `OBJECTID`, 2,000 a page and batches of 140, resumed across
  ticks, then marks the permits the pass missed removed. Rows go to permits (UTC dates, since the layer stores
  Central wall-clock times as UTC; expiry date; `EST_VALUE_OF_WORK` as `estimated` else `STATE_VALUATION` as `state`;
  `state_pin` `27123-` + `PIN`), a contractor permit_contacts row and a `permit_contractor` people_index row. 17 tests
  pass; 100% coverage of the new file and the scheduler; lint and `pnpm typecheck` clean; `pnpm typecheck:tests`
  still refused (NEEDS-HUMAN above). Verifier: pre-test FAIL (format and import order only: fixed by
  `biome check --write`), PASS; post-test PASS. Next: `saint-paul-permits` (PAULIE, issued from 2025-07-01).
- DECISION: fixtures/saint-paul-permits-open-data.json used status `Closed`, which the layer never has; it now uses
  `Finaled`. Live statuses: Finaled, Active/Issued, Inspected, Issued, Finaled - No Inspection, In Process.
- 2026-12-06, Part 1 build: `saint-paul-permits` ingestion chunk. `src/ingest/saint-paul-permits.ts` runs daily over
  PAULIE's EnerGov search: one-week date windows with `SearchModule: 2` (checked live: `SearchModule: 1` ignores the
  date filters, and paging stops at 10,000 rows), sorted by permit number, for permits issued or finaled in the
  last 14 days; every 30 days, and on the first load, every permit issued since 2025-07-01 (about 100,000). Only
  permits issued 2025-07-01 to today are kept. A permit whose search columns match the stored row is skipped; a new
  or changed one gets permitdetail and contacts, at most 400 a run, with the time budget checked before each permit.
  Rows go to permits (value as `estimated`, `state_pin` `27123-` + `MainParcel`, `detail_url`), permit_contacts
  (every contact, `entity_ref` = `GlobalEntityId`) and people_index (applicant, contractor, owner, `shared_key`
  `paulie:<GlobalEntityId>`). 18 tests pass; 100% coverage of the new file and the scheduler; lint (one false
  `useMathMinMax` hint on date strings) and `pnpm typecheck` clean; `pnpm typecheck:tests` still refused
  (NEEDS-HUMAN above). Verifier: pre-test FAIL (doc said `SearchModule: 1` and contacts `PageSize` 10, fixed and
  PageSize 100 checked live; time budget now checked per permit), PASS; post-test PASS. Next: another priority-1
  permit source (`rochester-permits`, `brooklyn-park-permits`, `logis-epermits`, `blaine-permits`,
  `st-cloud-permits`) or a bid source.
- DECISION: `saint-paul-permits` rescans permits finaled in the last 14 days daily instead of monthly (as
  docs/sources/saint-paul-permits.md first planned): the final-date filter makes it cheap (about 10 pages), and it
  reuses the issue-date scan code. Permits with no issue date (some completed cases) are not stored.
- DECISION: `saint-paul-permits` refetches detail and contacts only when a search column changes, so a value,
  description or contact edited with no change in the search row waits for the next search-row change; refetching
  every permit monthly would cost about 200,000 calls.
- 2026-12-06, Part 1 build: `rochester-permits` ingestion chunk. `src/ingest/xlsx.ts` reads an xlsx's first sheet
  with no library (zip central directory, `DecompressionStream('deflate-raw')`, shared and inline strings), for this
  and later xlsx sources (`bloomington-permits`). `src/ingest/rochester-permits.ts` runs daily: it lists the Laserfiche
  root, `*Archive` and year folders from 2018 (folder shape checked live once), then loads each new or modified
  monthly Detail Report Spreadsheet, oldest first, 100 permits a batch, resumed mid-file across ticks. Columns are
  found by header text (2018 and 2026 layouts). Rows go to permits (status `issued`, Excel serial issue dates,
  valuation, `address_norm` with the quadrant moved last), permit_contacts (contractor and owner first lines, the
  other lines as address) and people_index (`permit_contractor`, `permit_owner`). 24 tests pass; 100% coverage of
  the two new files and the scheduler; lint (the known `useMathMinMax` hint only) and `pnpm typecheck` clean;
  `pnpm typecheck:tests` still refused (NEEDS-HUMAN above). Verifier: pre-test FAIL (format, `<si/>` regex, load
  order: fixed), PASS (minor notes fixed: throw on a missing file date, `<t/>` regex, comments); post-test PASS (doc
  wrap and the normalized.md parcel note fixed). Next: `bloomington-permits` (xlsx, reuses the reader) or another
  priority-1 source (`brooklyn-park-permits`, `logis-epermits`, `blaine-permits`, `st-cloud-permits`) or a bid source.
- DECISION: `rochester-permits` stores no `county_pin` or `state_pin`: the sheet's `Parcel` is only the last 6 digits
  of the Olmsted PIN, and resolving it by a suffix scan over Olmsted parcels per permit is too costly in D1; permits
  join parcels by `address_norm`.
- DECISION: `rochester-permits` loads files oldest month first (not newest first) so a permit that appears in two
  months keeps the later row on a first load; a whole backfill (about 110 files) fits in two or three ticks anyway.
- 2026-12-06, Part 1 build: `washington-county-bids` ingestion chunk, with the shared CivicPlus Bids reader
  `src/ingest/civicplus-bids.ts` for the later CivicPlus sites (`maple-grove-bids`, `lakeville-bids`, `blaine-bids`,
  `st-cloud-bids`, `apple-valley-bids`). It runs daily: reads the all-bids list (refusing an empty one), marks bids
  gone from it removed, then reads the detail page of each bid that is new, came back, is open, or whose list title,
  status or closing changed, open first then highest `bidID`, at most 40 a tick with the 10-second robots.txt
  Crawl-delay and the budget checked before each bid. Rows go to opportunities (Central times as UTC via the new
  `usDateTimeToIso`, non-date closings in `due_text`, documents as absolute URLs, type from the title). Vendor
  Information notices and equipment auctions are skipped. 39 tests pass; 100% coverage of the new files,
  `normalize.ts` and the scheduler; lint (the known `useMathMinMax` hint only) and `pnpm typecheck` clean;
  `pnpm typecheck:tests` still refused (NEEDS-HUMAN above). Verifier: pre-test FAIL (tests would wait the real
  crawl delay; batch could overrun the deadline: fixed), FAIL (a deadline cut in the last batch reported done:
  fixed), PASS; post-test PASS. Next: `maple-grove-bids` on the same reader, adding the bid number, award sentence
  and bidder lines.
- DECISION: CivicPlus bids are reread only when open or when their list row changes, not on a schedule, so an
  edit to a closed bid's description that leaves title, status and closing alone is not picked up; rereading all
  810 Washington bids at a 10-second crawl delay would take about 20 ticks a pass.
- 2026-12-06, Part 1 build: `maple-grove-bids` ingestion chunk on the shared CivicPlus reader, which gained optional
  per-site hooks: `readEveryBid`, `bidNumber` (to `agency_number`, now part of every CivicPlus opportunity hash) and
  `award`. `src/ingest/maple-grove-bids.ts` runs daily and rereads all about 20 detail pages each pass; `parseAward`
  reads the award sentence (awardee, amount when printed, meeting date as `awarded_on`), the bid opening date and the
  bidder lines after the first "results" line (rank when printed, estimate lines skipped) into contract_awards,
  award_bidders and people_index (`awardee`, `bidder`). A changed award replaces its bidders and people_index rows; a
  description that no longer names an award marks it and its people_index rows removed. `normalize.ts` gained
  `monthDateToIso`; the test HTML builders moved to `tests/civicplus-html.ts`. 50 tests pass; 100% coverage of the
  new file, `civicplus-bids.ts`, `normalize.ts` and the scheduler; lint (the known `useMathMinMax` hint only) and
  `pnpm typecheck` clean; `pnpm typecheck:tests` still refused (NEEDS-HUMAN above). Verifier: pre-test FAIL (import
  order and format only: fixed), PASS; post-test PASS. Next: `lakeville-bids`, `blaine-bids`, `st-cloud-bids` or
  `apple-valley-bids` on the same reader (adding `Bid Number` and the QuestCDN number), or another priority-1 source.
- DECISION: a `maple-grove-bids` award is not marked removed when its bid leaves the all-bids list: the city prunes
  old bids from the list (nothing older than 24-15 on 2026-12-06), which does not undo the award. The opportunity
  itself is still marked removed.
- DECISION: `maple-grove-bids` sets `award_cents` only from "in the amount of" in the award sentence, never from the
  low bidder's amount; awards with results only in a PDF get no bidders.
- DECISION: adding `agency_number` to the CivicPlus opportunity hash makes every stored `washington-county-bids` row
  count as changed once on its next read (`agency_number` stays null there).
- 2026-12-06, Part 1 build: `anoka-county-bids` ingestion chunk. `src/ingest/anoka-county-bids.ts` runs daily and
  reads the purchasing page (`/288`, Current and Awarded Solicitations tables by `data-th`) and the Highway
  Department page (`/338`, `InfoAdvanced` items) 10 seconds apart (robots.txt Crawl-delay). Rows go to opportunities
  (type from the `RFP`/`RFB`/`LOI` prefix, due time from the last "no later than" in the prose on the `Opening Date`,
  status open or closed by that date, `awarded` or `cancelled` from the awarded table; highway bids with SP number,
  city and advertisement PDF), contract_awards (one per `Awarded To` line, amounts paired by line when the counts
  match, both cells in `award_text`) and people_index (`awardee`). Rows gone from both pages are marked removed;
  an empty purchasing page is refused. 21 tests pass; 100% coverage of the new file and the scheduler; lint (the
  known `useMathMinMax` hint only) and `pnpm typecheck` clean; `pnpm typecheck:tests` still refused (NEEDS-HUMAN
  above). Verifier: pre-test FAIL (unreachable `??` fallbacks under the 100% branch threshold: fixed with a cell
  helper and missing-cell tests; blank awardee status documented), PASS; tests then found multi-line awardee cells
  merged (`htmlToText` breaks only at a closing `</div>`; fixed in the source's line splitter); post-test PASS.
  Next: another priority-1 source (`hennepin-supplier-portal`, `bloomington-bids`, `saint-paul-bids`,
  `state-register`, `mndot-lettings`, `brooklyn-park-permits`, `logis-epermits`, `blaine-permits`,
  `st-cloud-permits`).
- DECISION: `anoka-county-bids` keys letters of interest (`Bid#` `N/A`) by `N/A:<title>`, highway bids by
  `SP <number>`, and awards by `<Bid#>:<line>`, since a bid can list several awardees (2026-15: two branches).
- DECISION: an `anoka-county-bids` award stays when its row leaves the awarded table (the county prunes old rows);
  it is marked removed only when its row lists fewer awardees or "No Award", as for `maple-grove-bids`.
- DECISION: an `anoka-county-bids` awarded row with a blank `Awarded To` is stored as `awarded` with no award row,
  because the county lists it under Awarded Solicitations.
- 2026-12-06, Part 1 build: `bloomington-bids` ingestion chunk. `src/ingest/bloomington-bids.ts` runs daily and
  reads the one list page (open-bids and recently-closed Drupal views) into opportunities: record id is the project
  number, else the title's `NN-NN` prefix, else the detail path; deadlines marked `Z` read as Central; open rows
  close once their deadline passes; Recently Closed rows keep the stored description, deadline and documents; body
  links are the documents; rows gone from both lists are marked removed and an empty page is refused. 18 tests pass
  (with the scheduler test); 100% coverage of the new file and the scheduler; lint (the known `useMathMinMax` hint
  only) and `pnpm typecheck` clean; `pnpm typecheck:tests` still refused (NEEDS-HUMAN above). Verifier: pre-test
  PASS, post-test PASS. Next: another priority-1 source (`hennepin-supplier-portal`, `saint-paul-bids`,
  `minneapolis-bids`, `state-register`, `mndot-lettings`, `brooklyn-park-permits`, `logis-epermits`,
  `blaine-permits`, `st-cloud-permits`).
- DECISION: `bloomington-bids` maps "Request for Developer Interest" to `rfi`, not `loi`: it asks for interest
  before any solicitation, like a request for information.
- 2026-12-06, Part 1 build: `hennepin-supplier-portal` not started. A plain GET of the open-events component with
  no cookies returns PeopleSoft's "You must have cookies enabled in order to sign in" error page (HTTP 200), so
  ingestion needs a cookie jar across the redirect chain, as `saint-paul-bids` does (Infor SSO). The committed
  samples are extracted JSON, not raw HTML, so the grid markup was not seen. Next: a shared cookie-jar fetch helper
  in `src/ingest/` with its tests, then capture the raw list and detail HTML (with a cookie jar) before building
  `hennepin-supplier-portal` and `saint-paul-bids` on it.
- 2026-12-06, Part 1 build: cookie-jar fetch helper chunk. `src/ingest/cookie-jar.ts` `withCookieJar(sourceFetch)`
  follows redirects by hand (each hop through the paced `SourceFetch`, at most 10), stores `Set-Cookie` by domain
  (host-only or `Domain`, mismatched domains refused, an empty value deletes), sends matching cookies on later
  requests, and turns a POST into a GET on 303 and 301/302. A live check (2026-12-06) confirmed the Hennepin open
  events page answers a cookie-less GET with one 302 that sets `nothing-PORTAL-PSJSESSIONID` (domain
  `.hennepin.us`), and the next GET with that cookie returns the grid (`SCP_PUB_AUC_VW_AUC_ID$0` `PFP0000558`,
  `ICStateNum`, `ICSID`), as `docs/sources/hennepin-supplier-portal.md` describes. 5 tests pass; 100% coverage of
  the new file; lint (the known `useMathMinMax` hint only) and `pnpm typecheck` clean; `pnpm typecheck:tests` still
  refused (NEEDS-HUMAN above). Verifier: pre-test FAIL (Biome format only: fixed), post-test PASS. Next: save the
  raw Hennepin list and detail HTML to `samples/hennepin-supplier-portal/`, then build `hennepin-supplier-portal`
  on the jar, then `saint-paul-bids`.
- 2026-12-06, Part 1 build: `hennepin-supplier-portal` ingestion chunk. `src/ingest/hennepin-supplier-portal.ts` runs
  daily through `withCookieJar`: one list GET (302 sets the guest session, then the grid with `ICStateNum` and
  `ICSID`), then for each open event a row-action POST for its detail, with a fresh list GET before every POST after
  the first (each POST moves the page state on). Rows go to opportunities: title `AUC_NAME`, description
  `DESCRLONG`, category from the list, status from `AUC_STATUS` (Posted is open until its end date passes), posted
  and due from the `CST`/`CDT` text, contact `NAME1`, type from the id prefix (`PFP` rfp, `CFB`/`NFB` bid, else
  other), and a guest detail link with the event's round and version. A detail page for another event is refused;
  an empty list is refused; an event gone from the list is marked removed. Raw list and detail HTML saved to
  `samples/hennepin-supplier-portal/`. 18 tests pass (with the scheduler test); 100% coverage of the new file and
  the scheduler; lint (the known `useMathMinMax` hint only) and `pnpm typecheck` clean; `pnpm typecheck:tests`
  still refused (NEEDS-HUMAN above). Verifier: pre-test PASS, post-test PASS. Process slip: the tests were run once
  before the pre-test review; both reviews still ran, each by a fresh verifier. Next: `saint-paul-bids` on the
  cookie jar, or another priority-1 source (`minneapolis-bids`, `state-register`, `mndot-lettings`,
  `brooklyn-park-permits`, `logis-epermits`, `blaine-permits`, `st-cloud-permits`).
- DECISION: `hennepin-supplier-portal` rereads every open event's detail each run (about 6 events, 13 requests)
  instead of only new or changed ones: the list row carries no version, so a changed description is only seen in
  the detail.
- DECISION: the weekly `hennepin-supplier-portal` event search (Awarded, Cancelled, Not Awarded after an event
  leaves the open list) is not built yet: an event that leaves the list is marked removed with its last status.
  Guests see no awardee or amount, so the search would only add a status.
- BLOCKED: `saint-paul-bids` ingestion: on 2026-12-06 (about 3:40 PM Central) `www.stpaulbids.com` now answers with
  one 302 straight to `land/99-2` (no SSO servlet hop), and every portal URL, the landing page included, returns
  `HTTP/2 200` with `content-length: 0`, with or without the session cookies (`AWSALB`, `INFORTAM`), for
  `list/SourcingEvent.XiOpenForBid`, `list/SourcingEvent.XiAllEvents` and `menu/XiSupplierHome`. Discovery fetched
  the same lists that way earlier the same day, so the portal is likely down or changed. Retry later; when it works,
  build from the all-events list, whose rows carry `_op_DerivedStatusForSupplier_spc_translation_cp_` (Open,
  Awarded, Cancelled, Pending Award), so one daily list read gives every event's status without marking closed
  events removed.
- 2026-12-06, Part 1 build: `minneapolis-bids` skipped for now: its eSupplier event list sits behind a Cloudflare
  managed challenge that a Worker cannot pass (docs/sources/minneapolis-bids.md); only the city's future list and
  tabulation PDFs answer plain HTTP. Took `mndot-lettings` instead.
- 2026-12-06, Part 1 build: `mndot-lettings` ingestion chunk. `src/ingest/mndot-lettings.ts` runs weekly: per letting
  year, GET `Abstract.aspx`, post back the year, Go with All dates, then the "Record Per page" All postback
  (`drpPage=20000`), checking the parsed rows against "Total number of record(s) found"; then GET the abstract CSV
  for each contract that is new or whose Posted Date changed. Each contract becomes an opportunity (status
  awarded), a contract award (low bidder, amount, MnDOT vendor number) and its award_bidders, with people_index rows
  keyed `mndot-lettings:<vendor number>`. The first load reads every year from 2016, at most 150 CSVs a tick,
  resuming at the year in its cursor; later runs read last year and on. Live checks (2026-12-06, through a
  Playwright session's in-page fetch with a non-browser User-Agent): the downlevel page has no `__EVENTTARGET`
  field but the postbacks still work, 2025 returned 136 rows on one page, 2026 143; CSVs exist only from the 2016
  letting year (older ones get a "Request Rejected" HTML page). Raw search and all-rows pages saved to
  `samples/mndot-lettings/`. 29 tests pass (with the scheduler test); 100% coverage of the new file and the
  scheduler; lint (the known `useMathMinMax` hint only) and `pnpm typecheck` clean; `pnpm typecheck:tests` still
  refused (NEEDS-HUMAN above). Verifier: pre-test PASS (entity decode order note fixed), post-test PASS. Next:
  retry `saint-paul-bids`, or another priority-1 source (`state-register`, `brooklyn-park-permits`,
  `logis-epermits`, `blaine-permits`, `st-cloud-permits`).
- DECISION: `mndot-lettings` stores the low bidder as the awardee. MnDOT lists these abstracts as "awarded
  contracts" and trunk highway construction goes to the lowest responsible bidder; the abstract gives no award
  date, so `awarded_on` stays null and the letting date goes to `bid_opened_on` and the opportunity's `due_at`.
- DECISION: `mndot-lettings` never marks a contract removed: abstracts are not withdrawn, and the weekly run reads
  only recent years, so a missing row means only that its year was not read.
- DECISION: `mndot-lettings` keeps the CSV's County in the opportunity description (`County: NOBLES`) instead of
  `county_fips`: no county-name-to-FIPS table exists yet, and a contract can span counties.
- DECISION: an abstract CSV with no "Bidder Number" block is stored as an award with no awardee rather than an
  error (post-test verifier note 1): every CSV seen has the block, and a cut-off download would fail the CSV parse
  or the Contract Id check first.
- 2026-12-06, Part 1 build: `saint-paul-bids` retried: `www.stpaulbids.com` still answers `200` with an empty body.
  Still BLOCKED (above); took `logis-epermits`.
- 2026-12-06, Part 1 build: `logis-epermits` ingestion chunk. `src/ingest/logis-epermits.ts` runs daily for 14 LOGIS
  cities: GET `search.aspx`, POST the search (`__EVENTTARGET=m$m$b$b$btnSearch`, issued dates plus the Telerik
  date-input client state JSON), POST the Excel export from the results page with the dates restated, read the xlsx
  with `xlsx.ts`, and refuse it unless its rows equal the search's "of N" total. Rows go to permits keyed
  `<city code>:<Permit #>`, with the contractor in permit_contacts and people_index. The first load reads each city
  month by month from 12 months back; later runs reread the last 60 days. Live checks (2026-12-06, in-page fetches in
  a Playwright session): without the client state the search ignores the dates; an export without the dates
  restated returns only the 10 rows on screen; with both, Maple Grove 2026-11 exported 1,051 rows (95,861 bytes);
  14 cities searched (about 5,550 permits in 2026-11). 26 tests pass (with the scheduler test); 100% coverage of the
  new file and the scheduler; lint (the known `useMathMinMax` hint only) and `pnpm typecheck` clean;
  `pnpm typecheck:tests` still refused (NEEDS-HUMAN above). Verifier: pre-test FAIL (stale registry
  `incremental_strategy`: fixed), FAIL (a test expected `LA` where `normalizeAddress` writes `LN`, normalize.ts:48:
  expectation fixed), PASS; post-test PASS. Next: another priority-1 source (`state-register`,
  `brooklyn-park-permits`, `blaine-permits`, `st-cloud-permits`), or retry `saint-paul-bids`.
- DECISION: `logis-epermits` skips Farmington (`fa`): its `search.aspx?city=fa` shows the city home page, so it has
  no public permit search.
- DECISION: `logis-epermits` backfills 12 months, not the decades the search holds: docs/schema/normalized.md sizes
  permits with one year of LOGIS. Older months can be added later by moving the backfill start.
- DECISION: `logis-epermits` rereads 60 days of issued permits daily (the source doc said 30) so more finals and
  cancellations are caught; a final more than 60 days after issue is not seen. Status is cancelled, else finaled,
  else issued; `expired` is never set because it would change with the calendar, not the source; `expires_on` is
  stored for queries.
- 2026-12-06, Part 1 build: `blaine-permits` ingestion chunk. `src/ingest/blaine-permits.ts` runs daily: one iMS
  guest sign-in (`Account/Anonymous`, whose token serves every search), then per issued day a `Find3` search
  (`dbo.iMSFind3PermitsIssuedDate`, `DateStart = DateEnd`), the redirect to its results page, the `Find3Export` post
  with the results page's token and the redirect to the CSV. The CSV row count must fit the results page (equal to
  the permit links when there is one page, else within "Page 1 of N" at that page size). Permits are keyed by
  `RecordNumber` with `issued_on` = the searched day; Applicant goes to `contractor_name`, an `applicant` contact and
  a `permit_applicant` people_index row. The first load reads the 365 days before today; later runs reread today and
  the 30 days before it. Live checks (2026-12-06, curl with a cookie jar, 100 ms apart): 2026-11-24 showed 12 links
  and exported 12 rows; 2026-11-03 showed "Page 1 of 2"; Sunday 2026-11-29 answered the search page with "No Results
  Found. Please Try Again." and no redirect. 25 tests pass (with the scheduler test); 100% coverage of the new file
  and the scheduler; lint (the known `useMathMinMax` hint only) and `pnpm typecheck` clean; `pnpm typecheck:tests`
  still refused (NEEDS-HUMAN above). Verifier: pre-test FAIL (a missing-column expectation, a resume test reusing
  `now`, an untested blank applicant in a run: fixed), FAIL (Biome line width, doc day count: fixed), PASS; post-test
  PASS. One test input was wrong (a row meant to lack a permit number had one in the RecordNumber column) and was
  corrected; the code was right. Next: another priority-1 source (`state-register`, `brooklyn-park-permits`,
  `st-cloud-permits`), or retry `saint-paul-bids`.
- DECISION: `blaine-permits` rereads 30 days daily, not LOGIS's 60: Blaine's export has no issue date, so each day
  is its own search (about four requests a day at the 1-second production delay), and 30 days keeps the daily run
  near two minutes. A final or cancellation more than 30 days after issue is not seen.
- DECISION: `blaine-permits` stores the Applicant as `contractor_name`: discovery found it is usually the contractor
  company (the registry's join key), and the CSV names no owner to tell owner-pulled permits apart. A person's name
  there gets `entity_kind` `unknown` in people_index. Detail pages, which list Contractor and Owner roles, are not read.
- DECISION: `blaine-permits` leaves `detail_url` null: the CSV has no `EncrID`, and result pages link only the first
  14 permits of a search.
- 2026-12-06, Part 1 build: PDF reader chunk. `src/ingest/pdf.ts` reads the positioned text of a PDF with no
  library (FlateDecode through `DecompressionStream`, object streams, WinAnsi simple fonts, ToUnicode maps, text and
  graphics state, form XObjects; inline images skipped) and `textLines` groups it into lines. It is the base for the
  three remaining priority-1 sources, which publish only PDFs (`brooklyn-park-permits`, `st-cloud-permits`,
  `state-register`). Live check (2026-12-06): the November 2026 Brooklyn Park valuation and event reports and the
  St. Cloud report all parsed, with every row's cells on one line (`2026-00004140 | Permit Issued | 08/28/2026 |
  MGT INSULATION INC | 2901 86TH LN N ...`); Brooklyn Park splits an address's ordinal suffix into its own string,
  so the source chunk must join cells within a column. 6 tests pass; 100% coverage of the new file; lint (the known
  `useMathMinMax` hint only) and `pnpm typecheck` clean; `pnpm typecheck:tests` still refused (NEEDS-HUMAN above).
  Verifier: pre-test FAIL (expected string, CRLF and dead branches, loose inline-image search, unbounded bfrange and
  form recursion: fixed), FAIL (Biome format, an untested sort arm: fixed), PASS; post-test PASS. Next:
  `brooklyn-park-permits` ingestion on this reader.
- DECISION: the PDF reader ignores a trailing partial character code and an unmatched `Q`, and rejects a ToUnicode
  bfrange wider than 255 codes (the spec keeps a range within one high byte), so a malformed map fails loudly
  instead of looping.
- 2026-12-06, Part 1 build: `brooklyn-park-permits` ingestion chunk. `src/ingest/brooklyn-park-permits.ts` runs
  daily: it reads the WordPress REST page's report links, pairs each month's valuation and event PDFs by link text,
  and loads every month not on the cursor's loaded list (so a late month such as September 2026 is still read; a
  month without its event report yet is reread until it appears). Rows go to columns by the header's x positions;
  a valuation report must match its Grand Totals count. Permits are keyed by permit number, with Issued To in
  `contractor_name`, an `applicant` contact and a `permit_applicant` people_index row. Live check (2026-12-06, one
  page request and two PDFs, cached under the gitignored `.cache/`): the November 2026 reports gave 181 permits,
  equal to the Grand Totals, every one joined to its issue event; the page lists 22 months with both reports. The
  fixture now holds report lines as [x, text] cells (still synthetic) so tests draw them into PDFs
  (`reportPdf` in tests/pdf-file.ts); `samples/brooklyn-park-permits/page.json` is the real REST response. 32 tests
  pass (with the scheduler and PDF tests); 100% coverage of the new file and the scheduler; lint (the known
  `useMathMinMax` hint only) and `pnpm typecheck` clean; `pnpm typecheck:tests` still refused (NEEDS-HUMAN above).
  Verifier: pre-test PASS (notes taken: reread a month until its event report appears, refuse two reports for one
  month, stale endpoint row in the source doc; rejected: `usDateToIso(first) as string` cannot be null, since
  normalize.ts:127-130 returns null only when the shape regex fails and `EVENT_DATE` already requires that shape);
  `pnpm typecheck` then caught `findLastIndex` (not in the lib target), replaced; post-test PASS. Next:
  `st-cloud-permits` on the PDF reader, then `state-register`.
- DECISION: `brooklyn-park-permits` reads a loaded month only once, so a report replaced after loading and later
  status changes (`Permit Issued` to `Permit Complete`) are not seen; square footage and the event report's staff
  User column are not stored.
- 2026-12-06, Part 1 build: PDF reader cell-split chunk. St. Cloud's monthly permit report draws several table cells
  in one TJ (`[(10/21/2026) -2454 (11/4/2026) -3344 ($31,743.59)] TJ`), so `src/ingest/pdf.ts` now splits a TJ at a
  gap wider than an em into separate items, each at its true x from glyph widths (`/Widths`, `/MissingWidth`, Type0
  `/W` and `/DW`) and text state (Tf size, Tc, Tw, Tz, `"`). Widths are read only when a split needs them; a font
  without one then fails loudly. Live check (2026-12-06): the November 2026 St. Cloud report's header splits into
  its ten columns (`Site Address` at x 89.6 ... `Issued Date` at 661.4) and rows into dated cells; the Brooklyn Park
  November reports, whose gaps never pass -250, still parse to 181 permits, all joined to their issue events. 27
  tests pass (PDF and Brooklyn Park); 100% coverage of pdf.ts; lint (the known `useMathMinMax` hint only) and
  `pnpm typecheck` clean; `pnpm typecheck:tests` still refused (NEEDS-HUMAN above). Verifier: pre-test FAIL (two
  Biome `useIterableCallbackReturn` errors: fixed), PASS; post-test PASS. Next: `st-cloud-permits` ingestion.
- 2026-12-06, Part 1 build: PDF reader item-width chunk. `src/ingest/pdf.ts` now sets `TextItem.width` (page-space
  advance) whenever the font gives glyph widths (`/Widths`, Type0 `/W` and `/DW`); fonts without them leave it unset.
  St. Cloud's report tables center each cell under its heading, so its parser needs a string's center, not its start.
  Live check (2026-12-06): every item of the November 2026 St. Cloud report has a width, and cell centers sit within
  about a point of their heading's center (`Site Address` heading center 139.1, cells 139.3 and 140.5). 8 PDF tests
  and 19 Brooklyn Park tests pass; 100% coverage of pdf.ts; lint (the known `useMathMinMax` hint only, plus the
  untracked `tests/scratch-stc.test.ts` live-check file) and `pnpm typecheck` clean; `pnpm typecheck:tests` still
  refused (NEEDS-HUMAN above). Verifier: pre-test PASS (note taken: a malformed non-number width would give NaN; not
  seen in any real file); post-test PASS. Next: rotated pages (September 2026 St. Cloud summary pages are
  `/Rotate 90`), then `st-cloud-permits` ingestion.
- 2026-12-06, Part 1 build: PDF reader rotated-page chunk. `src/ingest/pdf.ts` now reads each page's `/Rotate` and
  `/MediaBox` (inherited through the page tree) and reports positions on the page as a viewer shows it, turned
  clockwise by `/Rotate` with the media box corner at 0, 0; a `/Rotate` that is not a multiple of 90 fails loudly.
  Live check (2026-12-06): the September 2026 St. Cloud report's three `/Rotate 90` summary pages now read upright
  (`Qty` and `Fees Charged` on one line, width 16.8 instead of 0). 9 PDF and 19 Brooklyn Park tests pass; 100%
  coverage of pdf.ts; lint (the known `useMathMinMax` hint only) and `pnpm typecheck` clean; `pnpm typecheck:tests`
  still refused (NEEDS-HUMAN above). The tests ran once before the pre-test review, out of order; both reviews then
  ran as written. Verifier: pre-test PASS (note: a malformed media box would give NaN; not seen), post-test PASS.
  Next: `st-cloud-permits` ingestion.
- 2026-12-06, Part 1 build: `st-cloud-permits` ingestion chunk. `src/ingest/st-cloud-permits.ts` runs daily: it
  lists the reports page and reads each month from January 2026 not on the cursor's loaded list, oldest first, 10
  seconds apart (robots.txt `Crawl-delay: 10`). The reports are spreadsheets printed to PDF with every cell centered
  across and down, so each string goes to the column whose heading center is nearest its own center (item widths),
  and each row's cell takes the lines that balance around the row's permit-number line. Every permit number printed
  in the detail tables must become a row, and the rows may not pass the summary's GRAND TOTAL. Permit Type, Project
  Type (`sub_type`), Project Scope (`work_type`), description, applied and issued dates and valuation are stored;
  the contractor is a `contractor` contact (role_raw BUSINESS NAME or Contractor Name) and a `permit_contractor`
  people_index row. Live check (2026-12-06, the reports page and the eleven 2026 PDFs at the crawl delay, cached
  under the gitignored `.cache/`): all eleven parse, 348 to 638 permits a month, 5,527 in all. The fixture now holds
  cells as printed lines (still synthetic) and tests draw them centered into PDFs (`placedPdf` in tests/pdf-file.ts,
  a font with glyph widths). 53 tests pass (with the scheduler, Brooklyn Park and PDF tests); 100% coverage of the
  new file and the scheduler; lint (the known `useMathMinMax` hint only) and `pnpm typecheck` clean;
  `pnpm typecheck:tests` still refused (NEEDS-HUMAN above). Verifier: pre-test FAIL (Biome format, a timing
  assertion that could flake: fixed), FAIL (two uncovered branches: a redundant sort tie-break removed, a test added
  for rows whose lines nearly touch), PASS; post-test PASS. Next: `state-register` on the PDF reader.
- DECISION: `st-cloud-permits` starts at January 2026. Reports from April 2018 to 2025 are laid out differently by
  hand (2022 is a summary only; 2024 and 2025 print "Issued Date Project Valuation" as one heading, misspell
  "Spplied Date" and use "Permit Subtype"), and every one would need its own fixes; 2026 alone gives 5,527 permits.
- DECISION: `st-cloud-permits` accepts the hand-made variations of the 2026 reports: wrapped, stray-space and merged
  headings (a merged heading's width is shared by character count), export-style headings (RECORD ID, ADDR FULL
  LINE#, DATE OPENED, DATE STATUS), moving permits (the To location is the address, "Moved from <From>" the
  description), "####" cells as lost values (three July 2026 permits; two have no issue date), "$ -" as zero, and
  detail tables that list fewer permits than the summary counts (April 2026 543 of 544; April has no Commercial
  Building table). A month is read once, so later corrections to a posted report are not seen.
- 2026-12-06, Part 1 build: PDF reader advance, simple-font and size chunk. The State Register issue PDFs
  (InDesign) draw each word with its own Tj and no Td between them, and their simple fonts carry ToUnicode maps
  with a two-byte codespace. `src/ingest/pdf.ts` now advances the text position after each string by its width
  (PDF 9.4.4; fonts without widths still do not move), decodes simple fonts one byte per code whatever their
  ToUnicode codespace says (the Register's text came out as CJK before), and gives each item its `size` on the page
  so a parser can tell headings from body text. Live check (2026-12-06, cached under the gitignored `.cache/`):
  issues 51:20 to 51:22 read as clean text, with section headings at 24 pt, agencies at 16, divisions at 14,
  notice titles at 12.5 and body at 10; St. Cloud's 2026 reports still give 5,527 permits and Brooklyn Park's
  November reports 181 permits and 181 issue events. 47 tests pass (PDF, St. Cloud, Brooklyn Park); 100% coverage
  of pdf.ts; lint (the known `useMathMinMax` hint only) and `pnpm typecheck` clean; `pnpm typecheck:tests` still
  refused (NEEDS-HUMAN above). The tests ran once before the pre-test review, out of order; the reviews then ran
  as written. Verifier: pre-test FAIL (CLAUDE.md pdf.ts entry stale: fixed), FAIL (St. Cloud test items lacked
  the new `size`: fixed), PASS (two stale comments fixed); post-test PASS. Next: `state-register` ingestion.
- 2026-12-06, Part 1 build: `state-register` ingestion chunk. `src/ingest/state-register.ts` runs weekly: it reads
  the Revisor index for the newest volume and that volume's issue table, then each issue not yet loaded, oldest
  first, follows the Revisor's 302 to the mn.gov PDF and cuts the State Contracts and Non-State Public Bids
  sections into notices by font size (24 section, 15-16 agency, 14 division, 12.5 title, 10 body; footer, ad pages
  and superscripts skipped). Deadline (latest timed date near deadline words, question, pre-bid, meeting and
  opening dates skipped, a yearless date read forward from the issue date), contract, project or docket number,
  QuestCDN eBidDoc, emails and links come from the body. It fetches mn.gov only inside its robots.txt Visit-time
  (00:00 to 12:00 UTC), closes past-due notices each run, and after a new volume starts finishes the old one first.
  Live check (2026-12-06, cached under the gitignored `.cache/`): issues 51:1, 51:5, 51:10, 51:15, 51:20, 51:21 and
  51:22 give 62 notices, every deadline matching the printed text. The fixture now holds the printed layout
  (synthetic) and the expected rows; tests draw it into PDFs (`placedPdf` takes a font size). 50 tests pass (with
  the scheduler, PDF and St. Cloud tests); 100% coverage of the new file; lint (the known `useMathMinMax` hint only)
  and `pnpm typecheck` clean; `pnpm typecheck:tests` still refused (NEEDS-HUMAN above). Verifier: pre-test FAIL
  (Biome format, uncovered branches, dead null guards, an ad page dropping the agency: fixed), FAIL (two dead
  `?? 0` fallbacks: fixed), PASS (an unused parameter dropped, agency numbers now need a digit); post-test PASS.
  Next: another priority-1 source, or Part 1 tools.
- DECISION: `state-register` keys a notice by agency, division and lowercased title, not the planned
  volume:number:page:title, because most notices run in two or three issues in a row and the Minnesota State and
  MnDOT standing notices run every week; one row per notice keeps `new_bids` from listing repeats. `posted_at` stays
  the first issue's date. Two different notices with the same agency and title (a yearly printing bid) share a row,
  and the later one shows as changed. A run that starts inside mn.gov's Visit-time may finish a few minutes past
  12:00 UTC (the tick is capped at 10 minutes). The first load backfills the current volume only.
- 2026-12-06, Part 1 build: `new_bids` tool chunk. Every Part 1 priority-1 source now has ingestion or a `BLOCKED:`
  line (`minneapolis-bids` behind Cloudflare, `saint-paul-bids` blocked), so the build moves to the tools in
  docs/tool-ideas.md order. `src/tools/new-bids.ts` registers `mndex_new_bids`: opportunities first seen since a
  date or UTC time, newest first, removed rows left out, filtered by agency name (through `agencyId`), county FIPS,
  city, category, type or keyword (LIKE with `%` and `_` escaped), 1 to 100 per page with a `next_cursor` keyset on
  (first_seen_at, id). Input is JSON Schema through the SDK's `fromJsonSchema` (no new package; Workers get the
  SDK's cfWorker validator). `src/tools/sources.ts` names every ingested source with a link (a test checks it
  against `SOURCES`), so each bid carries source id, name, link (detail_url, else the source page) and as-of
  (source_as_of, else fetched_at). `src/tools/result.ts` holds shared result helpers. 16 tests pass (new-bids and
  server); 100% coverage of the new files and server.ts; lint (the known `useMathMinMax` hint only) and
  `pnpm typecheck` clean; `pnpm typecheck:tests` still refused (NEEDS-HUMAN above). Verifier: pre-test FAIL (Biome
  format in sources.ts: fixed), PASS; post-test PASS. Next: `search_bids`.
- DECISION: `new_bids` filters by county FIPS code, not county name, since no county-name table exists yet, and
  does not join `agencies`, which no ingester fills; it returns `agency_id`. Add both when a tool needs names.
- 2026-12-06, Part 1 build: `search_bids` tool chunk. `src/tools/search-bids.ts` registers `mndex_search_bids`:
  opportunities (removed rows left out) by keyword, agency, county FIPS, city, category, type, status, an exact
  bid number (agency number, QuestCDN or MnDOT SP) and a due window (after inclusive, before exclusive); open bids
  soonest due first, other searches latest due first, undated last; offset paging with `next_cursor`. The filters
  and row shape both bid tools share moved to `src/tools/bids.ts`, the test helpers to `tests/bid-rows.ts`;
  new_bids is unchanged. 26 tests pass (new-bids, search-bids, server); 100% coverage of src/tools and server.ts;
  lint (the known `useMathMinMax` hint only) and `pnpm typecheck` clean; `pnpm typecheck:tests` still refused
  (NEEDS-HUMAN above). Verifier: pre-test PASS (nit taken: two needless exports dropped); post-test PASS. Next:
  `license_changes`.
- DECISION: `search_bids` pages by offset, not a keyset, because its sort key (`due_at`) can be null and changes
  direction with the status filter; the table is small (about 15,000 rows), so offsets stay cheap.
- 2026-12-06, Part 1 build: `license_changes` tool chunk. `src/tools/license-changes.ts` registers
  `mndex_license_changes`: license_events seen since a date or UTC time, newest first, joined to the license (removed
  licenses included, so `removed` events show), filtered by kind of change, new status (status changes only, so
  `expired` lists lapsed licenses), license type, subtype or city (exact, case-insensitive) or five-digit ZIP (ZIP+4
  matches), 1 to 100 per page with a `next_cursor` keyset on (observed_at, event id). Each change carries old and new
  value, the license and its source (DLI export link, as-of the export's Last-Modified, else fetched_at). 13 tests
  pass (license-changes, server); 100% coverage of the new file; lint (the known `useMathMinMax` hint only) and
  `pnpm typecheck` clean; `pnpm typecheck:tests` still refused (NEEDS-HUMAN above). Verifier: pre-test FAIL (Biome
  format: fixed), PASS; post-test PASS. Next: `contractor_profile`.
- 2026-12-06, Part 1 build: `contractor_profile` tool chunk. `src/tools/contractor-profile.ts` registers
  `mndex_contractor_profile`: one contractor by DLI license number or by name (exactly one). It gives the license(s)
  with their license_events history; permits (removed left out) matched by license number (`contractor_license_number`
  or a permit_contacts `license_number`) or by `contractor_name_norm` equal to the license's name or DBA (or the given
  name through `normalizeName`); awards won and bids placed (on an award or a letting) by normalized name. Every row
  says how it matched (`license_number`, `name`, or in name mode `license_number_of_possible_match`), and a notice
  says name matches are possible matches (HARD RULE 6). Each section holds up to `limit` (1 to 25) rows, newest first,
  with a `more` flag; lists go to SQL as one JSON parameter through `json_each`, so no query nears D1's 100 bound
  parameters. 12 tests pass (contractor-profile, server); 100% coverage of the new file; lint (the known
  `useMathMinMax` hint only) and `pnpm typecheck` clean; `pnpm typecheck:tests` still refused (NEEDS-HUMAN above).
  Verifier: pre-test FAIL (two uncovered branches, permits found through a name-matched license labelled as sure:
  both fixed), PASS; post-test PASS. Not taken: capping license history, since it is bounded by at most 25 licenses
  and DLI writes a few events per license a year; tightening the bidder `removed_at` check, since the award_bidders
  CHECK (migrations/0004_bids.sql) links each row to exactly one of an award or an opportunity. Next:
  `property_profile`.
- DECISION: `contractor_profile` matches permits, awards and bids on each table's own normalized name column, not
  through people_index, since those columns are filled from the same `normalizeName` and are indexed; people_index
  stays for `person_records`.
- 2026-12-06, Part 1 build: `property_profile` tool chunk. `src/tools/property-profile.ts` registers
  `mndex_property_profile`: one property by `state_pin` or by street address and city (exactly one; the address goes
  through `normalizeAddress`, as the parcel and permit ingesters do). It gives the parcel(s) (removed ones last) with
  owner, taxpayer, values and tax in dollars, use, building, legal, centroid and sale history from parcel_sales;
  permits (removed left out, with their permit_contacts) and inspections (removed left out) matched by the parcels'
  `state_pin` or `address_norm`. Every row says how it matched (`state_pin`, `address`, or in address mode
  `state_pin_of_possible_match`), and a notice says address matches are possible matches (HARD RULE 6). Each section
  holds up to `limit` (1 to 25) rows, newest first, with a `more` flag; lists go to SQL as JSON through `json_each`.
  13 tests pass (property-profile, server); 100% coverage of the new file; lint (the known `useMathMinMax` hint only)
  and `pnpm typecheck` clean; `pnpm typecheck:tests` still refused (NEEDS-HUMAN above). Verifier: pre-test FAIL
  (Biome format: fixed), PASS (note taken: rows found through an address-matched parcel's PIN were labelled as sure,
  now `state_pin_of_possible_match`), PASS after that change; post-test PASS. Not taken: capping sale history, since
  it is bounded by at most 25 parcels and a few sales each. Next: `new_permits`.
- DECISION: `property_profile` does not list inspection violations; `inspection_history` will. No inspections
  source is ingested yet, so that section stays empty until one is.
- 2026-12-06, Part 1 build: `new_permits` tool chunk. `src/tools/new-permits.ts` registers `mndex_new_permits`:
  permits issued (default) or applied for on or after a date, newest first by that date, removed rows left out,
  filtered by city (exact, case-insensitive), county FIPS, words in the permit type, subtype or work type, words in
  the description (LIKE escaped), status, minimum valuation in dollars, contractor name (through `normalizeName`
  to `contractor_name_norm`, with a possible-match notice) or DLI license number (on the permit or a contact), 1 to
  100 per page with a `next_cursor` keyset on (date, id). Each permit carries its contacts and source. The permit
  row shape and contacts lookup moved to `src/tools/permits.ts` (property_profile uses it too; permits now also
  show `county_fips`), and `Query` and one `dollars` helper moved to `src/tools/result.ts`. `migrations/0007_permits_applied_on.sql`
  indexes `applied_on`, so the applied-date filter over about 1.3 million permits stays indexed like `issued_on`.
  73 tests pass (new-permits, property-profile, contractor-profile, migrations, server, new-bids, search-bids); 100%
  coverage of every changed tool file; lint (the known `useMathMinMax` hint only) and `pnpm typecheck` clean;
  `pnpm typecheck:tests` still refused (NEEDS-HUMAN above). Verifier: pre-test FAIL (Biome format; docs to update:
  both fixed; optional shared `dollars` taken), PASS; post-test PASS. Not taken: tying a cursor to its date mode,
  since a cursor reused across modes is caller misuse and only reorders paging. Next: `lookup_license`.
- NEEDS-HUMAN: apply `migrations/0007_permits_applied_on.sql` (a new index only) to the remote D1 database with
  the other migrations before deploying `mndex_new_permits`.
- 2026-12-06, Part 1 build: `lookup_license` tool chunk. `src/tools/lookup-license.ts` registers
  `mndex_lookup_license`: a DLI license by number (trimmed and uppercased; removed licenses included), or license
  holders by name, license type (exact, case-insensitive), status or city (at least one; not number and name
  together). A name goes through `normalizeName` and matches `name_norm` or `dba_name_norm` whole or by its first
  whole words (an indexed range from `norm + ' '` to `norm + '!'`), each row saying `name` or `dba_name`, with a
  possible-match notice (HARD RULE 6). Removed licenses are left out unless `include_removed`. 1 to 100 per page in
  license number order, `next_cursor` the last license number. The license row shape and fields moved to
  `src/tools/licenses.ts`, which contractor_profile now uses too. 20 tests pass (lookup-license,
  contractor-profile, server); 100% coverage of the three tool files; lint (the known `useMathMinMax` hint only)
  and `pnpm typecheck` clean; `pnpm typecheck:tests` still refused (NEEDS-HUMAN above). Verifier: pre-test PASS
  (note: contractor_profile does not uppercase a license number; left as is, since it matches exactly as given);
  post-test PASS (nit taken: CLAUDE.md line rewrapped). Next: `contract_awards_for`.
- 2026-12-06, Part 1 build: `contract_awards_for` tool chunk. `src/tools/contract-awards-for.ts` registers
  `mndex_contract_awards_for`: contract awards newest first by `awarded_on`, else `bid_opened_on` (undated last),
  removed awards left out, filtered by agency (through `agencyId`), awardee or bidder name (through `normalizeName`,
  whole name or first whole words, with a possible-match notice), words in the title or award text (LIKE escaped)
  and a since/until award date window; 1 to 100 per page with a `next_cursor` keyset on (award date, id). Each award
  carries its bidders in rank order (unranked last), its solicitation where the same source lists it, and its
  source (link to the solicitation page, else the source's). The whole-words range moved to `wordPrefix` and
  `startsWithWords` in `src/tools/result.ts` (lookup_license uses `wordPrefix`), and `Query` takes a table alias.
  49 tests pass (contract-awards-for, lookup-license, new-bids, search-bids, new-permits, server); 100% coverage of
  the three changed tool files; lint (the known `useMathMinMax` hint only) and `pnpm typecheck` clean;
  `pnpm typecheck:tests` still refused (NEEDS-HUMAN above). Verifier: pre-test PASS (nit taken: tool description
  names the award text); post-test PASS. Not taken: hiding a removed solicitation, since the award still happened
  and the link still identifies it. Next: `person_records`.
- DECISION: `contract_awards_for` lists awards only, not bid tabulations without an award: no ingester writes
  award_bidders rows tied to an opportunity (every row has `award_id`), so there are none to list yet.
- 2026-12-06, Part 1 build: `person_records` tool chunk. `src/tools/person-records.ts` registers
  `mndex_person_records`: a name search over people_index only (DATA DESIGN 9), the name through `normalizeName`
  and matched whole or by its first whole words, removed rows left out, an optional role, 1 to 100 per page with a
  `next_cursor` keyset on (name_norm, id). Each match gives the published name, entity kind, role, shared_key, the
  record table, a short summary of the record (one `json_each` query per record table on the page: licenses,
  parcels, permits, contract_awards, award_bidders; null for any other table or a missing row) and its source,
  with a notice that these are possible matches and only a shared_key joins records (HARD RULE 6). 10 tests pass
  (person-records, server); 100% coverage of the new file; lint (the known `useMathMinMax` hint only) and
  `pnpm typecheck` clean; `pnpm typecheck:tests` still refused (NEEDS-HUMAN above). Verifier: pre-test FAIL (Biome
  format: fixed), PASS; post-test PASS. Not taken: filtering removed records in the summaries, since people_index
  rows are rewritten and removed with their record. Next: `inspection_history`.
- 2026-12-07, Part 1 build: `minneapolis-food-inspections` ingestion chunk (taken before `inspection_history`, whose
  tables no ingester filled). `src/ingest/minneapolis-food-inspections.ts` checks the layer's edit date daily and
  skips when it is unchanged; after a republish it reads inspections from the last 60 days, and every 30 days all of
  them, then marks inspections the full pass did not see removed (with their people_index rows). It pages by
  `InspectionIDNumber` 2,000 rows at a time and holds back a page's last inspection when more rows follow, so an
  inspection is never split. The header row (`ViolationIDNumber` -1) gives the score; every other row is a
  violation, all of an inspection's violations written in one `json_each` insert and rewritten when its
  content_hash changes. Each named inspection adds a `facility` people_index row, shared_key the city food license
  number. 13 tests pass (plus ingest-scheduler and new-bids, which check `SOURCES` and source names); 100%
  coverage of the new file; lint (the known `useMathMinMax` hint only) and `pnpm typecheck` clean;
  `pnpm typecheck:tests` still refused (NEEDS-HUMAN above). Verifier: pre-test PASS (nits taken: unused exports
  dropped, Biome format); post-test PASS. Next: `inspection_history`.
- DECISION: `minneapolis-food-inspections` checks daily (one layer-info request) rather than weekly, like
  `minneapolis-permits`, so a run never lands just before the Friday republish and waits a week.
- 2026-12-07, Part 1 build: `inspection_history` tool chunk. `src/tools/inspection-history.ts` registers
  `mndex_inspection_history`: food inspections newest first (undated last), removed rows left out, by facility name
  (through `normalizeName`, whole name or first whole words), city food license number (case-insensitive), street
  address and city (through `normalizeAddress`) or state_pin, all combinable, optionally since a date; 1 to 100 per
  page with a `next_cursor` keyset on (inspected_on or '', id). Each inspection carries its violations in order and
  its source; name and address lookups add a possible-match notice (HARD RULE 6). 10 tests pass
  (inspection-history, server); 100% coverage of the new file; lint (the known `useMathMinMax` hint only) and
  `pnpm typecheck` clean; `pnpm typecheck:tests` still refused (NEEDS-HUMAN above). Verifier: pre-test FAIL
  (unreachable `?? null` branch: fixed), PASS; post-test PASS. Not taken: indexes on `address_norm` and
  `facility_license_ref`, since the table holds about 7,500 rows. Every Part 1 tool in docs/tool-ideas.md is now
  registered. Next: the verified Part 1 sources with no ingester and no `BLOCKED:` line, before "PART 1 COMPLETE":
  `hennepin-septic`, `bloomington-permits`, `burnsville-permits`, `moorhead-permits`, `ramsey-county-opportunities`,
  `dakota-county-bids`, `rochester-bids`, `brooklyn-park-bids`, `lakeville-bids`, `blaine-bids`, `st-cloud-bids`,
  `eagan-bids`, `burnsville-bids`, `coon-rapids-bids`, `apple-valley-bids`, `minnetonka-bids`, `st-louis-park-bids`,
  `moorhead-bids`. Also: `person_records` gives a null summary for the new `facility` rows (inspections); add one.
- 2026-12-07, Part 1 build: `person_records` inspection summary chunk. `src/tools/person-records.ts` now summarizes
  `facility` matches on `inspections` (license ref, address, state_pin, type, date, score, violation count); the
  tool description, README.md and docs/tool-ideas.md name the food facility role. The no-summary test row now
  points at `businesses`. 11 tests pass (person-records, server); 100% coverage of person-records.ts; lint (the
  known `useMathMinMax` hint only) and `pnpm typecheck` clean; `pnpm typecheck:tests` still refused. Verifier:
  pre-test PASS; post-test PASS. Next: the verified Part 1 sources listed above, starting with `hennepin-septic`.
- 2026-12-07, Part 1 build: `hennepin-septic` ingestion chunk. `src/ingest/hennepin-septic.ts` runs a weekly full
  pass: it reads the septic sites (layer 31, about 6,000, three pages, read again in each tick a pass spans), then
  pages the permits (layer 33) by `PERMIT_ID` 2,000 at a time and upserts 500 per batch, each with its site's
  address, city (as typed) and PID (`state_pin` '27053-' || PID), and then marks permits the pass did not see
  removed. Type `Septic (SSTS)` with the undocumented `PERMIT_TYPE` code as sub type; status `other`, since the layer
  publishes no status or dates; no contacts or people_index rows (no names published). 15 tests pass (plus
  ingest-scheduler and new-bids, 29 in all); 100% coverage of the new file; lint (the known `useMathMinMax` hint
  only) and `pnpm typecheck` clean; `pnpm typecheck:tests` still refused. Verifier: pre-test FAIL (a test never
  reached its SITE_ID error; Biome format), FAIL (the same for PERMIT_ID), PASS; post-test PASS. Next:
  `bloomington-permits`.
- DECISION: `hennepin-septic` sets `source_as_of` to the pass's start time: the MapServer layer has no edit date
  (`editingInfo` absent from the layer info) and is read live. Its permits carry no dates, so `mndex_new_permits`
  (filtered by issued or applied date) skips them; `mndex_property_profile` finds them by `state_pin`.
- 2026-12-07, Part 1 build: `bloomington-permits` ingestion chunk. `src/ingest/bloomington-permits.ts` checks
  daily: it reads the reports page, takes `.xlsx` links not loaded before (by URL), loads them oldest report month
  first (month from the file name), and upserts 100 permits per batch, resuming mid-file from its cursor. Type
  `Building`, status `issued`, `Total Valuation` as `valuation_kind` `city`, address_norm from the street and the
  city, source_as_of from the file's `Last-Modified`; the tenant goes to `permit_contacts` as `tenant`. 29 tests
  pass (bloomington-permits, ingest-scheduler, new-bids); 100% coverage of the new file; lint (the known
  `useMathMinMax` hint only) and `pnpm typecheck` clean; `pnpm typecheck:tests` still refused. Verifier: pre-test
  FAIL (an untested sort tie-break, an untested `&amp;` decode, Biome format, the same-URL re-post limit undocumented:
  all fixed), PASS; post-test PASS. Next: `burnsville-permits`.
- DECISION: `bloomington-permits` tenants stay out of people_index: the people_index roles have no tenant role, and
  the tenant is a business or project name with no shared key, so no person or contractor tool needs it.
- 2026-12-07, Part 1 build: `burnsville-permits` ingestion chunk. `src/ingest/burnsville-permits.ts` checks daily:
  it reads the Permit Reports page, takes each "Month YYYY" Document Center link not loaded before (month from the
  link text; other links skipped), oldest first, waits the robots.txt crawl delay (10 s) before each PDF and reads
  its one table through `pdf.ts`, with column starts from the header line (they shift month to month) and a wrapped
  cell's next line joined to its permit. Type `Commercial Building`, Construction Type as sub type, status
  `issued`, `$ -` as no valuation; the contractor goes to `permit_contacts` and people_index as
  `permit_contractor`. Requests share a cookie jar: the Document Center answers a first request with a cookie and a
  302 to the same URL. Checked against three real reports (2024-01, 2025-06, 2026-11). 33 tests pass
  (burnsville-permits, ingest-scheduler, new-bids); 100% coverage of the new file; lint (the known `useMathMinMax`
  hint only) and `pnpm typecheck` clean; `pnpm typecheck:tests` still refused. Verifier: pre-test PASS (nit taken:
  the 160-row pause test gets its own database); post-test PASS. Next: `moorhead-permits`.
- DECISION: `burnsville-permits` stores a Contractor of `Owner` or `N/A...` as no contractor, so those words never
  become a contractor in people_index; an owner's own name is kept as published, since the report does not say
  whose name it is.
- 2026-12-07, Part 1 build: `moorhead-permits` ingestion chunk. `src/ingest/moorhead-permits.ts` checks daily: it
  reads every page of the Building & Housing news list, opens each update post not loaded before, oldest first,
  and loads its year-to-date New Homes PDF through `pdf.ts` (100 permits per batch, resuming by post). Type
  `New Residential Building`, the section heading as sub type, the legal description as description, the memo
  date as source_as_of; PARCEL NUMBER `58.623.0400` becomes county_pin `58-623-0400` and state_pin
  `27027-58-623-0400`, which matched `open-parcels` for two real rows. The builder goes to `permit_contacts` and
  people_index as `permit_contractor`. Checked against the real October 2026 report (61 permits). 33 tests pass
  (moorhead-permits, ingest-scheduler, new-bids); 100% coverage of the new file; lint (the known `useMathMinMax`
  hint only) and `pnpm typecheck` clean; `pnpm typecheck:tests` still refused. Verifier: pre-test FAIL (`&`
  normalizes to `AND` in a test; Biome format), FAIL (a tag-split link label; the real report's blank line
  untested), PASS; post-test PASS. Not taken: counting page fetches against the query budget, as
  `burnsville-permits` does not either and a run makes about 30 requests at most. Next: `ramsey-county-opportunities`.
- DECISION: `moorhead-permits` stores an owner-builder (`SELF (<names>)`) as the permit's owner (`permit_contacts`
  role `owner`, people_index `permit_owner`, entity_kind `person` unless the name looks like a business), not as a
  contractor, since the report says the owners built the home themselves. Nothing is marked removed: each report
  is year to date, and a later report never drops an earlier month on purpose.
- 2026-12-07, Part 1 build: `ramsey-county-opportunities` ingestion chunk. `src/ingest/ramsey-county-opportunities.ts`
  checks daily: it reads the Doing Business page, takes the county's own links under "Open opportunities" and
  "Closed opportunities" (DemandStar skipped; a page in both counts as open), reads each page's Drupal node from its
  embedded `__NEXT_DATA__` (so no build id), and upserts one row per node id, marking the rest removed. Summary as
  description, department, due from the "submit ... by" prose (`due_at` with a time, else `due_text`; CST or CDT read
  as Minnesota time), closed once past due, estimate from the "award ... $" sentence, first email as contact, county
  file links as documents. Checked against the live listing and two open pages (2026-12-07). 29 tests pass
  (ramsey-county-opportunities, ingest-scheduler, new-bids); 100% coverage of the new file; lint (the known
  `useMathMinMax` hint only) and `pnpm typecheck` clean; `pnpm typecheck:tests` still refused. Verifier: pre-test
  FAIL (a `[^]` regex and Biome format in the test; two untested fallbacks: fixed), PASS; post-test PASS. Not taken:
  marking removed inside the upsert batch, as `bloomington-bids` does the same and a rerun repairs it. Next:
  `dakota-county-bids`.
- 2026-12-07, Part 1 build: `dakota-county-bids` ingestion chunk. `src/ingest/dakota-county-bids.ts` checks daily:
  it reads the listing's AEM `.model.json`, takes the link list's requests (the "Newspaper legal notices" page
  skipped), reads each request's `.model.json` (components found by `:type` at any depth), and upserts one row per
  content path, marking the rest removed. Title with its `RFP - `/`RFQ - `/`RFI - ` prefix removed (type from it),
  description, "Proposals due:" or "Quotes due:" with the year from `lastModifiedDate` (`due_at` with a time, else the
  day as `due_text`; closed once past), the email paragraph as contact, `/content/dam/` files as documents,
  `lastModifiedDate` as source_as_of; zero-width spaces stripped. 28 tests pass (dakota-county-bids, ingest-scheduler,
  new-bids); 100% coverage of the new file; lint (the known `useMathMinMax` hint only) and `pnpm typecheck` clean;
  `pnpm typecheck:tests` still refused. Verifier: pre-test PASS; post-test PASS, checked against the real listing and
  one request export (stale "fetch details whose lastModified changed" doc line: fixed). Not taken: a yearless due day
  earlier than the last edit rolls to next year, so a page edited after its deadline would read as open; closed
  requests leave the listing, so this does not arise in practice. Next: `rochester-bids`.
- 2026-12-07, Part 1 build: `rochester-bids` ingestion chunk. `src/ingest/rochester-bids.ts` checks daily: it reads
  the Bid & Proposal Requests page, takes each GovStack accordion item (the "Electronic Bid Requests" bidVAULT
  pointer skipped; an item with an empty title skipped), and upserts one row per title, marking the rest removed.
  Title with its `Request for ...:` prefix removed (type from it), posted from "Opened:", due from the "... Due:" line
  (`due_at` with a time, read as Minnesota time, else the day as `due_text`; closed once past, since items stay
  listed), PDF links as documents. A page with no accordion at all throws rather than marking every row removed;
  a page with only the pointer marks every request removed. Checked against the saved live page (the Link BRT RFQ,
  due 2026-10-21 11:59 p.m.). 28 tests pass (rochester-bids, ingest-scheduler, new-bids); 100% coverage of the new
  file; lint (the known `useMathMinMax` hint only) and `pnpm typecheck` clean; `pnpm typecheck:tests` still refused.
  Verifier: pre-test FAIL (unreachable `??` fallbacks and an untested minute-less time: fixed), PASS; post-test PASS.
  Next: `brooklyn-park-bids`.
- 2026-12-07, Part 1 build: `brooklyn-park-bids` ingestion chunk. `src/ingest/brooklyn-park-bids.ts` checks daily: it
  reads the Bids and RFPs page through the WordPress REST API, takes each "Other projects" table row after the
  header, and upserts one row per name + packet URL, marking the rest removed. Closing date as `due_text` (closed
  the day after, since rows stay listed), PDF links as documents (trailing `>` dropped from the link text), the
  page's `modified` (Minnesota local time) as source_as_of. A page with no table throws rather than marking every
  row removed; a table with only its header marks every row removed. Checked against the saved live JSON (3 rows,
  closing 2026-11-04 to 2026-11-20). 30 tests pass (brooklyn-park-bids, ingest-scheduler, new-bids); 100% coverage of
  the new file; lint (the known `useMathMinMax` hint only) and `pnpm typecheck` clean; `pnpm typecheck:tests` still
  refused. Verifier: pre-test FAIL (an untested `cells[0]` fallback; source doc and registry still said "skip when
  modified is unchanged": fixed), PASS (nit taken: row and cell tags may carry attributes); post-test PASS.
- DECISION: `brooklyn-park-bids` reprocesses the page on every run instead of skipping an unchanged `modified`: it
  is one request, and a row's status must turn closed as days pass with no page edit.
  Next: `lakeville-bids`.
- 2026-12-07, Part 1 build: `lakeville-bids` ingestion chunk. `src/ingest/lakeville-bids.ts` reads the City of
  Lakeville CivicPlus Bids module through the shared `civicplus-bids.ts`, daily, with the 10-second crawl delay and no
  award parser. The shared parser now takes `agency_number` from a detail page's `Bid Number` row when there is one
  (Lakeville, Blaine, St. Cloud, Apple Valley), else the site's `bidNumber` hook; checked against the saved live
  detail page (bidID 2, `26-11`). 50 tests pass (lakeville-bids, ingest-scheduler, washington-county-bids,
  maple-grove-bids, new-bids); lint (the known `useMathMinMax` hint only) and `pnpm typecheck` clean;
  `pnpm typecheck:tests` and a coverage run still refused. Verifier: pre-test PASS; post-test PASS. Next: `blaine-bids`.
- 2026-12-07, Part 1 build: `blaine-bids` ingestion chunk. `src/ingest/blaine-bids.ts` reads the City of Blaine
  CivicPlus Bids module through the shared `civicplus-bids.ts`, daily, with the 10-second crawl delay and no award
  parser. Shared parser additions: a list row's optional `Bid No.` line (the real list threw "unknown layout"
  without it); `questcdn_id` from `Bid ID Number` in `Plan & Spec Available`, else `eBidDoc #`/`eBiDoc #` in the
  description; descriptions drop the `document.write` email script and its `<noscript>` warning, and curly quote,
  dash and ellipsis entities decode. Checked by the verifier against the saved list and detail (bidID 78: `26-30`,
  QuestCDN 10145762). 64 tests pass (blaine-bids, lakeville-bids, ingest-scheduler, washington-county-bids,
  maple-grove-bids, new-bids, search-bids); lint (the known `useMathMinMax` hint only) and `pnpm typecheck` clean;
  `pnpm typecheck:tests` still refused. Verifier: pre-test PASS; post-test PASS. Not taken: keeping the list's
  `Bid No.` for a bid whose detail page is gone (rare; the detail's `Bid Number` is the same). Next: `st-cloud-bids`.
- 2026-12-07, Part 1 build: `st-cloud-bids` ingestion chunk. `src/ingest/st-cloud-bids.ts` reads the City of St. Cloud
  CivicPlus Bids module through the shared `civicplus-bids.ts`, daily, with the 10-second crawl delay and no award
  parser. Shared parser changes: the all-bids list repeats a bid once per category (St. Cloud: 311 rows, 250 bids),
  so each `bidID` is read once, from its first listing after the skip filter; `questcdn_id` also comes from
  `QuestCDN project number NNNN` in the description (bid 275: 10263699); the type reads plural "Requests for
  Proposals/Qualifications" (St. Cloud's category) as `rfp`. Registry and source doc counts corrected to 250 bids.
  67 tests pass (st-cloud-bids, ingest-scheduler, washington-county-bids, maple-grove-bids, lakeville-bids,
  blaine-bids, new-bids, search-bids); lint (the known `useMathMinMax` hint only) and `pnpm typecheck` clean;
  `pnpm typecheck:tests` still refused. Verifier: pre-test PASS; post-test PASS. Next: `apple-valley-bids`.
- 2026-12-07, Part 1 build: `apple-valley-bids` ingestion chunk. `src/ingest/apple-valley-bids.ts` reads the City of
  Apple Valley CivicPlus Bids module through the shared `civicplus-bids.ts`, daily, with the 10-second crawl delay
  and no award parser; it skips the `Bid Postings in Official Newspaper` category (yearly website-designation
  notices, not bids). The `Bid Number` row goes to `agency_number` as published (`City Project 2026-105`); the shared
  QuestCDN match now also reads `Quest CDN project number is NNNN` (bid 160: 10152832). 69 tests pass
  (apple-valley-bids, st-cloud-bids, ingest-scheduler, washington-county-bids, maple-grove-bids, lakeville-bids,
  blaine-bids, new-bids, search-bids); lint (the known `useMathMinMax` hint only) and `pnpm typecheck` clean;
  `pnpm typecheck:tests` still refused. Verifier: pre-test PASS; post-test PASS. Next: `coon-rapids-bids`.
- 2026-12-07, Part 1 build: `coon-rapids-bids` ingestion chunk. `src/ingest/coon-rapids-bids.ts` reads the City of
  Coon Rapids RFP page daily: the items of its News Flash widget only (title, summary, link), keyed `news:<AID>` or
  `document:<id>`, "Solicitation for Proposals" as `rfp` and "Request for Quotations" as `rfq`, a deadline with its
  year in the summary as `due_text` (closed the day after), unlisted rows marked removed; a page with no News Flash
  widget throws instead. The RFP widget was still empty on 2026-12-07, so the fixture follows the same widget's live
  markup on the city home page, saved as `samples/coon-rapids-bids/home-news-flash.html`. 39 tests pass
  (coon-rapids-bids, ingest-scheduler, new-bids, search-bids); lint (the known `useMathMinMax` hint only) and
  `pnpm typecheck` clean; `pnpm typecheck:tests` and a coverage run still refused. Verifier: pre-test PASS (nit
  taken: build the row once); post-test FAIL ("Request for Quotations" typed `other`: fixed, the test's expected
  value corrected to `rfq`), then PASS. Next: `eagan-bids`, `burnsville-bids`, `minnetonka-bids`,
  `st-louis-park-bids`, `moorhead-bids`.
- 2026-12-07, Part 1 build: `eagan-bids` ingestion chunk. `src/ingest/eagan-bids.ts` reads the City of Eagan `/rfp`
  page daily: each "Bids Previously Received" sentence becomes a bid keyed by City Contract number (`awarded` with
  an award sentence, else `closed`; bids-received date as `due_text`; Ad for Bid PDF as a document, never fetched),
  and each award becomes a `contract_awards` row (awardee, base bid, award date) with an `awardee` people_index row,
  replaced when the award changes. Entries that drop off stay stored, as the source doc says; source_as_of is the
  JSON-LD `dateModified`. Checked against the saved page (9 entries, 26-17's DBA awardee, 25-17 with no link).
  53 tests pass (eagan-bids, ingest-scheduler, new-bids, search-bids, contract-awards-for, person-records); lint
  (the known `useMathMinMax` hint only) and `pnpm typecheck` clean; `pnpm typecheck:tests` still refused.
  Verifier: pre-test FAIL (an untested empty-text branch; the test's expected rowsChanged was 4 where 3 rows
  change: both fixed in the test), PASS; post-test PASS (nit taken: build the row once).
  DECISION: the RFP section ("No current RFPs/SOQs.") is not read: free text with no example to parse yet.
  Next: `burnsville-bids`, `minnetonka-bids`, `st-louis-park-bids`, `moorhead-bids`.
- 2026-12-07, Part 1 build: `burnsville-bids` ingestion chunk. `src/ingest/burnsville-bids.ts` reads the City of
  Burnsville "Bids and RFPs" page daily: the Document Center links under the "Requests for Proposal" heading only,
  keyed by city project number (`27-409`; else `document:<id>`, else the link), as open `rfp` rows with the project
  number in `agency_number` and the PDF in `documents`; unlisted rows marked removed; a page without the heading
  throws instead. Fixture rewritten as a synthetic `page_html` of the section; checked against the saved page (6
  RFPs, 27-409 to 27-414). 37 tests pass (burnsville-bids, ingest-scheduler, new-bids, search-bids); lint (the known
  `useMathMinMax` hint only) and `pnpm typecheck` clean; `pnpm typecheck:tests` still refused. Verifier: pre-test
  PASS; post-test PASS.
  DECISION: the RFP PDFs (1.4 MB each, 10-second crawl delay) are not fetched, so `due_text` stays empty; the city
  takes an RFP down when it closes, so listed means open and removal marks the close.
  Next: `minnetonka-bids`, `st-louis-park-bids`, `moorhead-bids`.
- 2026-12-07, Part 1 build: `minnetonka-bids` ingestion chunk. `src/ingest/minnetonka-bids.ts` reads the City of
  Minnetonka bid postings accordion daily, skipping the "Active Bids / None at this time." placeholder: each bid keyed
  by city project number (else `item:<accordion id>`), project number as `agency_number`, QuestCDN bid document
  number as `questcdn_id`, contact as published, and overview, bid number, deadline, location and quantities in the
  description; the deadline is read with Rochester's `dueDate` (closed once past); a deadline with no year stays only
  in the description. Unlisted bids marked removed; a page with no accordion widget throws. Fixture rewritten as a
  synthetic `page_html`; checked against both saved pages (live: none; 2026-03-14 Wayback copy: 25609 and 26305).
  50 tests pass (minnetonka-bids, ingest-scheduler, rochester-bids, new-bids, search-bids); lint (the known
  `useMathMinMax` hint only) and `pnpm typecheck` clean; `pnpm typecheck:tests` still refused. Verifier: pre-test
  PASS (coverage nit taken: edge-branch tests added; one restating comment removed); post-test PASS.
  NEEDS-HUMAN: minnetonka-bids: the city's Akamai returns 403 to plain HTTP, so the Worker's fetch will likely record
  HTTP 403 as `last_error`; ask the City of Minnetonka to allow MNdex's User-Agent (MNdex does not evade bot checks).
  Next: `st-louis-park-bids`, `moorhead-bids`.
- 2026-12-07, Part 1 build: `st-louis-park-bids` ingestion chunk. `src/ingest/st-louis-park-bids.ts` reads the City
  of St. Louis Park Legal Notices table daily and keeps only advertisements for bids (`bid`), requests for proposals
  (`rfp`) and requests for qualifications or quotes (`rfq`): keyed by PDF path without its `/v/<n>/` upload version,
  the Information column as title (else the link title), the link title as description, the notice type as
  `status_raw`, the first published date as `posted_at`, the PDF as a document. Rows that age off are marked removed;
  a page with no table rows throws. Fixture rewritten as a synthetic `page_html`; checked against the saved page
  (42 notices, 7 bids and RFPs). 38 tests pass (st-louis-park-bids, ingest-scheduler, new-bids, search-bids); lint
  (the known `useMathMinMax` hint only) and `pnpm typecheck` clean; `pnpm typecheck:tests` and coverage still
  refused. Verifier: pre-test FAIL (import order and line length: fixed), FAIL (three untested `??` fallbacks in
  `parseRow`: restructured and tested), PASS; post-test PASS.
  DECISION: status is `unknown`, not `open`: the deadline is only in the PDF (not fetched) and rows stay listed about
  six months, so listed does not mean open.
  DECISION: the key drops the `/v/<n>/` upload version so a re-uploaded PDF updates its row instead of adding one.
  NEEDS-HUMAN: st-louis-park-bids: the city's Akamai returns 403 to plain HTTP, so the Worker's fetch will likely
  record HTTP 403 as `last_error`; ask the City of St. Louis Park to allow MNdex's User-Agent (MNdex does not evade
  bot checks).
  Next: `moorhead-bids`.
- 2026-12-07, Part 1 build: `moorhead-bids` ingestion chunk. `src/ingest/moorhead-bids.ts` reads the City of
  Moorhead Bids and Procurement page daily: each post in its "Open RFPs" GovStack feed is fetched and stored keyed by
  post path (h1 title, RFQ or request for quotes as `rfq`, else `rfp`; posted date; the `RFP - <department>` category
  as department; body text as description; due from the timeline's closing line, else a line naming a due date, read
  with Rochester's `dueDate`, closed once past; PDF links as documents). Posts that leave the feed are marked
  removed; a page with no feed list, a failed post fetch or a post with no title throws before anything is written.
  Saved real pages this session as samples (the bids page with its empty feed, a filled `/news/` feed, the Wayback
  snow removal RFP post); fixture rewritten as a synthetic page and posts. 39 tests pass (moorhead-bids,
  ingest-scheduler, new-bids, search-bids); lint (the known `useMathMinMax` hint only) and `pnpm typecheck` clean;
  `pnpm typecheck:tests` still refused. Verifier: pre-test PASS; post-test PASS.
  Next: the Part 1 build list in docs/tool-ideas.md and the registry: find any verified, in-scope Part 1 source
  with no ingestion yet.
- 2026-12-07, Part 1 build: session end. Verified Part 1 sources still without ingestion (from the registry):
  `spps-bids`, `shakopee-bids`, `shakopee-permits`, `maplewood-permits`, `cottage-grove-permits`,
  `roseville-permits` (`minneapolis-bids` is skipped behind Cloudflare and `saint-paul-bids` is BLOCKED, both
  logged above). Next: `spps-bids`, then the others in that order.
- 2026-12-07, Part 1 build: `spps-bids` ingestion chunk. `src/ingest/spps-bids.ts` reads the Saint Paul Public
  Schools GetAll open-solicitations table daily: each row keyed by solicitation number (also `agency_number`), the
  title from `Sol Name` after the number, `Type` as `status_raw` (ITB as `bid`, RFP as `rfp`), synopsis as
  description, closing and pre-conference times as `due_at` and `prebid_at`, buyer as contact, the row's GetAll link
  as detail URL; closed once past due, since expired rows stay listed (the 2023 bakery ITB). Unlisted rows marked
  removed; a page with no table throws, an empty table removes every row. Fixture rewritten as a synthetic
  `page_html`; checked against the saved page (3 rows). 37 tests pass (spps-bids, ingest-scheduler, new-bids,
  search-bids); lint (the known `useMathMinMax` hint only) and `pnpm typecheck` clean; `pnpm typecheck:tests` and
  coverage still refused. Verifier: pre-test FAIL (Biome format of one long line: fixed), PASS; post-test PASS.
  DECISION: GetAll labels every time "CST" all year; read as Central wall-clock time (CDT in summer), as the district
  means local time.
  DECISION: the live page never closes its table, so the parser reads rows to the end of the page.
  Next: `shakopee-bids`, `shakopee-permits`, `maplewood-permits`, `cottage-grove-permits`, `roseville-permits`.
- 2026-12-07, Part 1 build: `fix(part1): test type errors` chunk. Test byte helpers (`tests/xlsx-file.ts`), stream
  helpers (ingest-helpers, mndot-lettings) and the permit tests' file maps now use `Uint8Array<ArrayBuffer>`, and the
  maple-grove-bids `SITE.skip` test passes a real `ListedBid`; no assertion changed. `pnpm typecheck:tests` is clean;
  94 tests pass (xlsx, ingest-helpers, mndot-lettings, maple-grove-bids, bloomington-permits, rochester-permits,
  logis-epermits); lint (the known `useMathMinMax` hint only) and `pnpm typecheck` clean. Verifier: pre-test PASS;
  post-test PASS. Removed the fix-first paragraph from docs/discovery-prompt.md.
  Next: `shakopee-bids`, `shakopee-permits`, `maplewood-permits`, `cottage-grove-permits`, `roseville-permits`.
- 2026-12-07, Part 1 build: `shakopee-bids` ingestion chunk. `src/ingest/shakopee-bids.ts` reads the City of
  Shakopee RFPs & Bids table (Revize CMS) daily and every listed posting's detail page, keyed by Revize record id:
  link text as title, `Project No.` in the summary as `agency_number`, opening date as `posted_at`, closing date and
  time as `due_at` (`due_text` with no time; closed once past, as expired postings stay listed), summary and ad text
  (contact emails dropped, per the source doc) as description, `Quest project #` as `questcdn_id`, PDF links as
  documents, type from the title then the text (else null). Unlisted postings marked removed; a page with no table, a
  failed detail fetch or a detail page with no posting text throws before anything is written. Fixture rewritten as
  a synthetic list page and detail pages; checked against the saved pages (19 postings, record 25 parsed in full).
  39 tests pass (shakopee-bids, ingest-scheduler, new-bids, search-bids); lint (the known `useMathMinMax` hint only),
  `pnpm typecheck` and `pnpm typecheck:tests` clean. Verifier: pre-test FAIL (Biome format; untested branches for
  missing date cells and an untitled PDF link: tested), PASS; post-test PASS.
  DECISION: every listed posting's detail page is read daily, not only new ones, so changed ad text and documents
  are caught; the list holds a few dozen postings at most.
  DECISION: the source doc and registry said 2 postings were listed, but the saved list page has 19 (ids 14 to 39,
  one open); both now describe the saved page.
  Next: `shakopee-permits`, `maplewood-permits`, `cottage-grove-permits`, `roseville-permits`.
- 2026-12-07, Part 1 build: session end. Next: `shakopee-permits`. Its registry notes say it uses the same Tyler
  EnerGov API and bodies as `saint-paul-permits` on another host and tenant, so the chunk should move the shared
  EnerGov code out of `src/ingest/saint-paul-permits.ts` into a shared module (as `civicplus-bids.ts` serves several
  cities) with a per-site config, then add `src/ingest/shakopee-permits.ts`. After it: `maplewood-permits`,
  `cottage-grove-permits`, `roseville-permits`.
- 2026-12-07, Part 1 build: `shakopee-permits` ingestion chunk. The Tyler EnerGov reader moved from
  `src/ingest/saint-paul-permits.ts` to the shared `src/ingest/energov-permits.ts` with a per-site `EnergovSite`
  (Self Service URL, tenant, agency, city, county FIPS, PIN digits, first stored issue date, people_index shared-key
  prefix); Saint Paul's behaviour and test assertions are unchanged (its test now passes the site). Write SQL binds the
  source id; the changed-row check keeps it inlined so 100 ids fit D1's 100 bound parameters.
  `src/ingest/shakopee-permits.ts`: Shakopee ePortal, tenant `ShakopeeMNProd`, Scott County 27139 with 9-digit PINs,
  shared key `shakopee-energov:<GlobalEntityId>`. A contact whose person name is just its contact type
  (`ELECTRICAL CONTRACTOR`) counts as having no person name (applies to both sites). Live probe this session: the
  `SearchModule: 2` week search filters by issue date on Shakopee too (70 permits 2026-11-24 to 2026-11-30, all in
  range); the oldest issue date is 1985-08-20. 49 tests pass (saint-paul-permits, shakopee-permits, ingest-scheduler,
  new-permits, property-profile, contractor-profile, person-records); lint (the known `useMathMinMax` hint only),
  `pnpm typecheck` and `pnpm typecheck:tests` clean. Verifier: pre-test FAIL (Biome format: fixed), PASS; post-test PASS.
  DECISION: Shakopee stores every permit issued since 1985-01-01, as property history is worth the first load of
  about 136,000 permits (detail and contacts, 400 a run, about two weeks of hourly ticks); the shared 7-day window
  stays, as Shakopee issues about 70 permits a week.
  Next: `maplewood-permits`, `cottage-grove-permits` (EnerGov: a new site config over `energov-permits.ts`),
  `roseville-permits`.
- 2026-12-07, Part 1 build: `cottage-grove-permits` ingestion chunk (taken before `maplewood-permits`, as it is one
  site config). `src/ingest/cottage-grove-permits.ts` over the shared `energov-permits.ts`: tenant
  `CottageGroveMNProd`, Washington County 27163 with 13-digit PINs, shared key `cottage-grove-energov:<id>`, permits
  issued since 1994-01-01. The shared reader now reads a row's street from `FullAddress` when every address line is
  empty (legacy imports). Live probe this session: the oldest issue date is 1994-01-31 (`CG-1994-00031`, legacy),
  not 2017 as the registry said; registry, source doc and coverage corrected. 39 tests pass (cottage-grove-permits,
  saint-paul-permits, shakopee-permits, ingest-scheduler, new-permits, property-profile); lint (the known
  `useMathMinMax` hint only), `pnpm typecheck` and `pnpm typecheck:tests` clean. Verifier: pre-test PASS; post-test
  PASS.
  DECISION: Cottage Grove runs on the shared daily schedule instead of the source doc's one load plus a monthly
  check: while the public view stays frozen the daily run is a few empty searches, and new permits are picked up the
  day the city publishes them again.
  Next: `maplewood-permits` (Accela Citizen Access), then `roseville-permits`.
- 2026-12-07, Part 1 build: `maplewood-permits` ingestion chunk. New shared `src/ingest/accela-permits.ts` reads an
  Accela Citizen Access Building search from a per-site `AccelaSite` (base URL, agency, city, county FIPS, PIN digits,
  first opened date): GET the WebForms form, POST it back with the week's dates, page the 10-row grid by its `Next >`
  postback, and GET the detail page of each record whose grid row is new or changed. Stores Record Number, type,
  project name (work type), description, status, opened date (`applied_on`), address (`address_norm` with the leading
  direction moved last, as the owner address and parcels write it), Ramsey PIN (`state_pin`), Job Value (`estimated`),
  the licensed professional (contractor, license number, people_index `shared_key` = license number; the
  `NEED CITY LICENSE OR INFO` placeholder skipped) and the owner. Temporary online applications (`26TMP-…`, no detail
  link) are skipped. `src/ingest/maplewood-permits.ts` is the site config. Live probes this session (Playwright and
  curl, 100 ms+ apart): a postback without Referer and Origin is refused ("Potential cross-site request forgery
  attacks"); a plain full postback returns the grid; 103 records for 2026-11-23 to 2026-12-07 over 11 pages (the
  "100+" label is not a cap); records start in January 1999 (1995 to 1998 empty, start dates before 1995 error); license
  numbers have DLI's shape (`EA807196`, `CR807184`); the CSV export (`Export2CSV.ashx?flag=256`) has no detail link.
  Source doc, registry, schema mapping, coverage and endpoint catalog updated; real grid, detail and CSV samples added.
  51 tests pass (maplewood-permits, ingest-scheduler, new-permits, property-profile, contractor-profile,
  person-records); `accela-permits.ts` and `maplewood-permits.ts` 100% covered; lint (the known `useMathMinMax` hint
  only), `pnpm typecheck` and `pnpm typecheck:tests` clean. Verifier: pre-test PASS; post-test PASS.
  DECISION: ingestion pages the grid instead of using the CSV export, because only the grid carries each record's
  detail link (licensed professional, owner, value and parcel are only on the detail page).
  DECISION: first load from 1999-01-01 (about 90,000 records, at most 400 detail pages a run, about ten days of hourly
  ticks), then daily the last 30 days and every 30 days the last year. A monthly rescan of all history would mean about
  9,000 grid pages of about 500 KB each; status changes on records over a year old are rare and are not followed.
  DECISION: a WebForms grid's paging is tied to its session, so a window cut short by the tick budget is searched again
  from its first page on the next run; records already stored with the same grid row are not fetched again.
  Next: `roseville-permits` (a new `AccelaSite` over `accela-permits.ts`; its grid adds an expiration column and its
  detail page an applicant, which the reader does not parse yet).
- 2026-12-07, Part 1 build: `roseville-permits` ingestion chunk. `src/ingest/roseville-permits.ts` is a new
  `AccelaSite` (`ROSEVILLE_MN`, Ramsey 27123, 12-digit PINs) over `src/ingest/accela-permits.ts`, which now also
  reads: the grid's Expiration Date as `expires_on` (null where a site has no such column; an unreadable date
  throws), street-only grid addresses (`address_norm` in the site's city, a trailing `Unit`/`Apt`/`Ste`/`Suite`/`#`
  dropped as parcels keep units apart), the detail page's Applicant (business name, else the person; stored as an
  `applicant` contact and a `permit_applicant` people_index row, no phone or email), a Licensed Professional block
  that starts with an email line (dropped), and the `Work Valuation ($):` label. Maplewood rows are unchanged apart
  from `expires_on` null and the applicant in the content hash. Live probe this session (1 s apart): a plain HTTP
  postback for 2026-11-30 to 2026-12-07 returned "Showing 1-10 of 100+" and the `Next >` postback "Showing 11-20";
  the real grid section is saved as `samples/roseville-permits/search-results-grid.html`. Fixture rewritten as
  synthetic Accela HTML. 57 tests pass (roseville-permits, maplewood-permits, ingest-scheduler, new-permits,
  property-profile, contractor-profile, person-records); `accela-permits.ts` and `roseville-permits.ts` fully
  covered; lint (the known `useMathMinMax` hint only), `pnpm typecheck` and `pnpm typecheck:tests` clean. Verifier:
  pre-test PASS (one regex suggestion taken: `Ste`-like street words are no longer cut); post-test PASS.
  DECISION: Roseville's first load starts at 1995-01-01, the earliest start date Maplewood's identical Accela search
  accepts, because Roseville's history depth could not be measured: later probes this session got Accela's own
  "connection attempt failed" page, then 503 and Cloudflare 502 pages. Empty early weeks cost two requests each,
  once. Measure the oldest record when Accela answers and move `firstOpenedDate` up.
  Next: check the registry for any verified, in-scope Part 1 source still without ingestion and docs/tool-ideas.md
  for any Part 1 tool not registered; if none, append PART 1 COMPLETE and start PAID LAUNCH. The untracked
  `captures/maple-grove-permits/` is another writer's work and was left alone.
- BLOCKED: `minneapolis-bids` ingestion: the eSupplier (PeopleSoft) event list answers plain HTTP and headless
  Chrome with a Cloudflare managed challenge (HTTP 403), and the "Go to Event" postback got 403 too, so a Worker
  cannot read it (2026-12-06 discovery and build entries above; docs/sources/minneapolis-bids.md). This line makes
  the earlier "skipped for now" entry a formal block.
- 2026-12-07, Part 1 build: completion check. Every verified Part 1 registry entry has `src/ingest/<id>.ts`
  except `minneapolis-bids` and `saint-paul-bids`, which are BLOCKED above; every Part 1 tool in
  docs/tool-ideas.md (`new_bids`, `search_bids`, `license_changes`, `contractor_profile`, `property_profile`,
  `new_permits`, `lookup_license`, `contract_awards_for`, `person_records`, `inspection_history`) is registered
  in src/server.ts; the Part 1 tables have migrations. Next: PAID LAUNCH chunk 1 (plans and keys) from
  docs/plans/paid-launch.md.
PART 1 COMPLETE
- 2026-12-07, PAID LAUNCH: chunk 1, plans and keys. `src/billing/plans.ts` holds the Free, Pro and Business prices
  and limits from docs/plans/paid-launch.md (`PLANS`, `planFor`); `src/billing/keys.ts` creates a Free customer and
  API keys (`mndex_` plus 32 random bytes in base64url, stored only as a SHA-256 hex hash and a 12-character prefix),
  with the plan's key limit checked inside the insert so two requests cannot pass it at once. `migrations/0008_billing.sql`
  adds `customers`, `api_keys`, `usage` and `watch_items`; docs/schema/normalized.md has a Billing section.
  36 tests pass (billing-keys, migrations); lint (the known `useMathMinMax` hint only), `pnpm typecheck` and
  `pnpm typecheck:tests` clean. Verifier: pre-test FAIL (lint format, plan wording, key-limit race), FAIL (plan
  wording for `client_reference_id`), PASS; post-test PASS.
  DECISION: `usage` is keyed by a `subject` (`customer:<id>`, or a hashed IP for calls without a key) instead of a key
  id, so a Business customer's five keys share one daily limit and keyless Free calls are metered per IP without
  storing the IP itself. The plan's Metering section now says so.
  DECISION: Payment Links carry the customer id, not a key id, as `client_reference_id`; the plan now says so.
  DECISION: customer email is not unique, so a signup with someone else's email never hands out a key to their
  account.
  Next: PAID LAUNCH chunk 2, auth and metering on `/mcp` and `/mcp/k/<key>`.
- 2026-12-07, PAID LAUNCH: chunk 2, auth and metering. `src/billing/metering.ts` finds the caller of `/mcp` and
  `/mcp/k/<key>`: an `Authorization: Bearer` key (a header that is not Bearer is a 401) or the path key, looked up by
  hash among unrevoked keys (an unknown or revoked key is a 401 with `WWW-Authenticate: Bearer`), or with no key the
  Free plan counted per SHA-256 of `CF-Connecting-IP`. `meterCall` counts the call in `usage` and refuses it over
  the plan's daily limit with an error naming the limit, the reset time (next midnight UTC) and the upgrade link.
  `createMndexServer(env, meter)` runs the meter before every tool but `mndex_status`. README Use and CLAUDE.md
  updated. 109 tests pass (metering, server, worker, billing-keys and the ten tool tests that call the server);
  lint (the known `useMathMinMax` hint only), `pnpm typecheck` and `pnpm typecheck:tests` clean. Verifier:
  pre-test FAIL (a malformed `%` path key threw instead of a 401; fixed by not decoding the path key, as keys are
  URL-safe), PASS; post-test PASS.
  DECISION: the upgrade link in the limit error is the Worker's own `/` until the public pages chunk builds it; the
  Payment Link URLs come with the Stripe chunk.
  DECISION: the meter raises the count only while under the limit, in one upsert, so refused calls are not counted
  and concurrent calls cannot overshoot.
  DECISION: IPs are hashed with plain SHA-256, a pseudonym rather than anonymous; the privacy page (chunk 5) must
  say daily call counts are kept per hashed IP for calls without a key.
  Next: PAID LAUNCH chunk 3, Stripe (`/stripe/webhook`, plan changes, `/welcome`).
- 2026-12-07, PAID LAUNCH: chunk 3, Stripe. `src/billing/stripe.ts` verifies `Stripe-Signature` (HMAC-SHA256 over
  `t.payload` through `crypto.subtle.verify`, 5-minute tolerance, any `v1`), reads Stripe with plain `fetch`
  (`stripeGet`, 10-second timeout, Stripe's error message on failure) and handles `checkout.session.completed`,
  `customer.subscription.updated` and `customer.subscription.deleted`; other events are acknowledged as ignored.
  `src/billing/welcome.ts` serves `/welcome?session_id=...`: reads the Checkout Session, applies it, and shows a new
  paid customer's first key once (`createFirstApiKey` in `keys.ts`, one conditional insert) with no-store and
  no-referrer headers. `src/pages/html.ts` holds `htmlPage` and `escapeHtml`. README Use, CLAUDE.md and the plan's
  Billing section and launch checklist updated. 54 tests pass (stripe, html, billing-keys, worker, metering); lint
  (the known `useMathMinMax` hint only), `pnpm typecheck` and `pnpm typecheck:tests` clean. `pnpm test:coverage` on
  the chunk's files needed approval this session and was not run; the post-test verifier traced every branch by
  hand. Verifier: pre-test FAIL (event order, an old checkout replayed over a newer subscription, a two-key race),
  FAIL (test typing, format), PASS after fixes; post-test PASS.
  DECISION: the plan comes from the subscription price's `lookup_key` (`pro`, `business`), not Payment Link
  metadata, so one setting serves both checkout and subscription events. `active`, `trialing` and `past_due` keep
  the paid plan (past_due while Stripe retries); every other status is Free.
  DECISION: every plan-changing event re-reads the subscription from Stripe, since Stripe does not guarantee event
  order.
  DECISION: a checkout changes a customer only if it is on Free, or has the same (or no) Stripe customer and
  subscription. A refused paid checkout throws, so the webhook answers 500 and shows in the Stripe dashboard; a
  refused unpaid one (an old checkout replayed) changes nothing.
  DECISION: `/welcome` never shows a key for a checkout with a `client_reference_id`, so paying for someone else's
  customer id cannot reveal their key.
  DECISION: a checkout without a reference whose subscription ended or is incomplete still gets a Free customer and
  key on `/welcome`; that is no more than a Free signup.
  NEEDS-HUMAN: in Stripe, give the Pro and Business monthly prices the lookup keys `pro` and `business`, and set each
  Payment Link's success URL to `https://<host>/welcome?session_id={CHECKOUT_SESSION_ID}`.
  NEEDS-HUMAN: set the Worker secrets: `pnpm exec wrangler secret put STRIPE_SECRET_KEY --name <WORKER_NAME>` and
  `pnpm exec wrangler secret put STRIPE_WEBHOOK_SECRET --name <WORKER_NAME>` (values from 1Password, MNdex item).
  NEEDS-HUMAN: in the Stripe dashboard (Developers → Webhooks), add `https://<host>/stripe/webhook` for
  `checkout.session.completed`, `customer.subscription.updated` and `customer.subscription.deleted`.
  Next: PAID LAUNCH chunk 4, watchlists and alerts.
- 2026-12-07, PAID LAUNCH: chunk 4, watchlists and alerts. `src/tools/watch.ts` (`mndex_watch_add`, `mndex_watch_list`,
  `mndex_watch_remove`, `mndex_alert_webhook`) and `src/tools/alerts.ts` (`mndex_alerts`); `src/billing/alerts.ts`
  holds one query per watch kind (license events and permits for a license number; license events, permits and
  contract awards for a contractor name; parcel changes and permits for a PIN; new bids or new permits for a saved
  search by words, county and city); `src/billing/alert-webhook.ts` (`pushAlerts`) runs after each ingest tick.
  `migrations/0009_alerts.sql` adds `ingest_ticks` and `watch_items.pushed_at`. `createMndexServer(env, access)` now
  takes the caller, meter and upgrade link; `Caller` carries `customerId`. README Use, CLAUDE.md, the schema doc and
  the plan's Alerts section updated. 76 tests pass in the chunk's six test files, plus 78 in the 10 tool tests that
  share `tests/bid-rows.ts`; lint (the known `useMathMinMax` hint only), `pnpm typecheck` and `pnpm typecheck:tests`
  clean. Verifier: pre-test FAIL (lint; changes past 100 per item lost silently; webhook query budget; no
  carry-over test), PASS after fixes; post-test PASS.
  Rejected finding: "each statement in a `db.batch()` counts toward the 1,000-query limit" (src/billing/alert-webhook.ts:4).
  The design (docs/discovery-prompt.md DATA DESIGN 5) counts a batch as one query, and every ingest source relies on
  it; a push costs 3 queries per customer, 77 at the 25-customer cap, inside the 100 the 900-query tick leaves.
  DECISION: alerts end at `ingest_ticks.finished_tick_at`, the start of the last finished tick, because ingestion
  stamps every row with its tick's start but commits over up to 10 minutes; reading up to "now" could skip rows a
  running tick commits later.
  DECISION: pulls (`checked_at`) and webhook pushes (`pushed_at`) keep separate cursors, so one never uses up the
  other's alerts.
  DECISION: an item lists at most 100 changes per window, newest first; with `more: true` its `since` and the notice
  point to the read tools for the rest, since one tick shares one timestamp and a finer cursor is impossible.
  DECISION: `mndex_alerts` checks 25 items a call (up to 50), least recently checked first, and reports
  `items_pending`; a tick pushes to at most 25 webhook customers, picked at random so failing webhooks cannot hold
  every slot, and 100 items each. A failed POST (non-2xx, redirect or 10-second timeout) is logged and retried next
  tick.
  DECISION: the plan named no way to set the webhook, so `mndex_alert_webhook` sets or clears it and returns a new
  `whsec_` secret once (stored as-is in `customers.webhook_secret`, as it must sign). Its header copies Stripe's:
  `MNdex-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256 of "<t>.<body>">`.
  DECISION: keyed Free customers may list and remove watch items and clear the webhook (so a downgraded account can
  clean up); adding items, alerts and setting a webhook need Pro or Business. Calls without a key get an error.
  DECISION: watch tools count toward the daily call limit like the read tools.
  Next: PAID LAUNCH chunk 5, public pages (`/`, `/signup`, `/terms`, `/privacy`).
- 2026-12-07, PAID LAUNCH: chunk 5, public pages. `src/pages/public.ts` serves `/` (what MNdex is, the plans, every
  source in `SOURCE_INFO` with its link and as-of date from `ingest_state`, and how to connect from claude.ai, Claude
  Code, Claude Desktop and other MCP clients), `/terms` and `/privacy` with the plan's wording; other methods get 405.
  `src/billing/signup.ts` serves `/signup`: a form, and on POST a Free customer and key shown once (no-store,
  no-referrer) with Subscribe links carrying its `client_reference_id`. `countUnderDailyLimit` is the shared atomic
  daily counter behind `meterCall` and the signup limit. `PRO_PAYMENT_LINK` and `BUSINESS_PAYMENT_LINK` are plain,
  optional vars in `app.prod.env` passed through `scripts/wrangler.mjs` (empty or `https://`). README Use, CLAUDE.md and
  the plan updated. 67 tests pass in the six touched test files (public-pages, signup, worker, wrangler-config,
  metering, stripe); lint (the known `useMathMinMax` hint only), `pnpm typecheck` and `pnpm typecheck:tests` clean.
  Verifier: pre-test PASS (minor notes fixed: call count from `PLANS`, malformed body is a 400, wrap-proof test);
  post-test PASS (Referrer-Policy assertion added).
  DECISION: signups are limited to 3 per hashed IP per UTC day, counted in `usage` as `signup:<hash>`, and only after
  the email is valid. One email may hold several Free accounts; no email is sent, so ownership cannot be checked.
  DECISION: Payment Links are optional plain vars; while empty, the plans table says "Checkout opens soon", so the
  Worker deploys before Stripe is set up.
  DECISION: the Subscribe links on `/` carry no customer id and so start a new account (key shown on `/welcome`);
  only the page that shows a Free key links an upgrade to that key. The over-limit error still points to `/`.
  NEEDS-HUMAN: after creating the Payment Links, set `PRO_PAYMENT_LINK` and `BUSINESS_PAYMENT_LINK` in `app.prod.env`
  and run `pnpm worker:deploy`.
  Next: PAID LAUNCH chunk 6, local end to end (`pnpm local:smoke`).
- 2026-12-07, PAID LAUNCH: chunk 6, local end to end. `pnpm local:smoke` (`scripts/local-smoke.mjs`) writes a
  local-only Wrangler config, applies `migrations/` and a seed to a local D1 in a temp folder, runs `wrangler dev
  --local`, fires one tick and checks ten things: home page, bad key 401, tools/list, a Free call, a call over the
  limit, a Pro watch_add, alerts before and after the tick, and that no source ran. All ten pass; no process left.
  Its first run found a real bug: `src/worker.ts` exported `MCP_PATH`, and workerd refuses to start when the main
  module has a named export that is not a handler, so the Worker would not have deployed. `MCP_PATH` moved to
  `src/billing/metering.ts`, and a test now pins `src/worker.ts` to its default export. 25 tests pass in
  local-smoke, worker and metering; lint (the known `useMathMinMax` hint only), `pnpm typecheck` and
  `pnpm typecheck:tests` clean. Verifier: pre-test PASS (Cloudflare credentials now stripped from the child env);
  post-test PASS, with its own smoke run.
  DECISION: the tick goes through `/cdn-cgi/local/scheduled?time=<ms>&format=json` instead of `--test-scheduled` and
  `/__scheduled`: this wrangler always serves that route, it takes an explicit tick time and returns the outcome.
  DECISION: the seed sets every `SOURCE_INFO` id (read from `src/tools/sources.ts`, a superset of `SOURCES`) never
  due, so the smoke tick fetches no real site; the last check confirms no source ran.
  DECISION: the permit is stamped an hour ahead and the tick two hours ahead, so the alert window (watch item added,
  tick] holds it without waiting; the Free key's usage row is seeded far over any limit.
  DECISION: the local config pins `compatibility_date` 2026-11-01 and `nodejs_compat`, the values the config tests
  use, since the real ones live in 1Password.
  Next: finish PAID LAUNCH (move the plan's lasting content to README.md and docs/, delete the plan).
- 2026-12-07, PAID LAUNCH: wrap-up. Every chunk is done and `pnpm local:smoke` passes. The plans and prices moved to
  README.md (Use); the billing, metering, alerts and public pages design, local testing and the owner's launch steps
  moved to the new docs/billing.md; docs/plans/paid-launch.md is deleted. CLAUDE.md and docs/schema/normalized.md
  now point to docs/billing.md. README Status now says Part 1 and the paid launch are built, with eleven read tools.
  NEEDS-HUMAN: create the Stripe account, the Pro and Business products with monthly prices, and their Payment Links
  (dashboard: Product catalog, then Payment Links); store the secret key and webhook secret in 1Password (MNdex item).
  NEEDS-HUMAN: apply `migrations/0008_billing.sql` and `migrations/0009_alerts.sql` to the remote D1 database with
  `pnpm exec wrangler d1 migrations apply <D1_DATABASE_NAME> --remote`, then run `pnpm local:smoke` and
  `pnpm worker:deploy`. Deploy from 76a111e or later: before it, local workerd refused to start the Worker
  because of the `MCP_PATH` export.
  Next: Part 2 discovery, starting with the Secretary of State business data terms.
PAID LAUNCH COMPLETE
- 2026-12-07, Part 2 discovery: `sos-business-data` (Secretary of State business filings). Commercial Business Bulk
  Data costs $710 per monthly file with a signed Electronic Media License Agreement and an MBLS account; Active
  Business Data (names and primary addresses) $30 a week; name searches $35 each. Free only for media, researchers and
  non-commercial use, which MNdex is not. The license allows publishing to paying customers but not bulk resale or
  repackaging. The site terms forbid scraping (wording from a search excerpt; the page itself was blocked) and
  sos.mn.gov now answers with a Radware bot challenge, so `cost_model: paid`, `automation_allowed: no`,
  `status: needs-human`; never fetched again. Registry, docs/sources/sos-business-data.md, access options, endpoint
  catalog and coverage (new Part 2 section) updated.
  DECISION: business names in Part 2 come from free sources (state vendor payments and contract awards, licenses),
  without SOS file numbers, as the prompt's free route says.
  NEEDS-HUMAN: when paying customers justify it, order the commercial Business Bulk Data
  (https://www.sos.mn.gov/business-liens/business-liens-data/business-data-available): MBLS account, signed license
  agreement, $710 per file. Also read the site terms page in a browser to confirm the quoted scraping ban.
  NEEDS-HUMAN: delete `samples/sos-business-data/new-business-filings-2026.html` and
  `samples/sos-business-data/minnesota-business-snapshot-data.html` (uncommitted bot-challenge pages, not data; this
  session cannot delete files).
  Note: `captures/maple-grove-permits/` is untracked from an earlier session; left as is.
  Next: Part 2, state contract awards and vendor payments (Minnesota Management and Budget transparency data).
- 2026-12-07, Part 2 discovery: `mmb-transparency` (MN Open Checkbook, Oracle BI). Contracts 2.0 - Main Report
  gives every state agency contract from SWIFT (id, dates, type, payee, total amount, agency): 43,584 active in
  FY2027, updated nightly. Its guest entry URL plus `saw.dll?Go&Path=...&Format=csv` returns CSV over plain HTTP with
  a browser-like user agent, but ignored the P0-P3 filter (three tries) and stopped at 35,620 rows of all years; the
  fiscal-year prompt filters only in a browser. Public domain, no bot clause, robots.txt 404, ShieldSquare script
  present: `automation_allowed: unclear`, `cost_model: free`, `status: verified`. Payments by payee, grants and
  purchase orders not yet explored. mn.gov MMB pages answered plain HTTP with a ShieldSquare captcha after one
  request. Registry, docs/sources/mmb-transparency.md, fixture, capture, catalog, coverage and access options updated.
  DECISION: stopped after three failed filter attempts; the build chunk must find a filter that works (prompt values
  on a Go URL) or log `BLOCKED:`.
  NEEDS-HUMAN: delete uncommitted discovery leftovers in `samples/mmb-transparency/`: `contracts-since-293600.csv`
  (6 MB) and `contracts-go-head.xml` (10 MB) full exports, and `index.html` (a captcha page); and
  `.playwright-cli/Contracts-2-0---Main-Report.csv` (the 7.4 MB FY2027 browser export, gitignored).
  Next: Part 2, explore the Payments dashboard's payee report path, then professional licensing boards.
- 2026-12-07, Part 2 discovery: `mmb-transparency` payments. `Payments 5.2 - by Payee` gives each payee's total
  paid in a budget year (no agency, id, address or date). Its Go URL filters with
  `Action=Navigate&P0=1&P1=eq&P2="Budget Calendar"."Budget Period"&P3="2027"`: 34,009 payees, 1.06 MB, matching the
  dashboard; without `Action=Navigate`, or with no `P` values, it returns all years summed. Go URL `P` values only
  feed an analysis' prompted filter column. The contracts report instead filters on the page variable
  `Fiscal_Year`, which a Go URL cannot set, and `P` values on `"Contracts"."Contract Begin Year"` returned the same
  unfiltered 6.1 MB (two tries). Sample, fixture key `paymentsByPayeeCsv`, source doc, registry, catalog, coverage
  and capture updated.
  DECISION: payments ingest one Go URL per budget year (current and prior), full refresh daily; contracts can only use
  the unfiltered export capped at 35,620 rows, which the build chunk must log as partial or blocked.
  Note: payment and contract payees include people (`LAST FIRST`), so they go into people_index.
  Next: Part 2, professional licensing boards (health boards, accountancy, real estate, engineering, cosmetology).
  Leads from a first search (not yet evaluated): the Nursing, Pharmacy and Medical Practice boards sell licensee lists
  (https://mn.gov/boards/nursing/about-us/general-information/lists-data-requests.jsp,
  https://mn.gov/boards/pharmacy/public/datarequests.jsp, https://mn.gov/boards/medical-practice/consumers/data), so
  bulk is `paid`; the free routes are their verification lookups (Medical Practice: Professional Profile and AIM
  DocFinder, updated daily) and Nursing's monthly discipline PDFs (https://mn.gov/boards/nursing/public/discipline).
  Minn. Stat. 214.071 requires each health board to keep a licensee directory. Start with those, then
  https://mn.gov/elicense/agencies for the other boards.
- 2026-12-07, Part 2 discovery: `mn-licensing-boards` (health licensing boards and AELSLAGID). Licensee lists are
  sold (Medical Practice mailing list with a service fee, Nursing data requests by credit card, Dentistry $5 per
  license type), so `cost_model: paid`. The free lookups are unreachable: `pnpm capture` of the AELSLAGID roster, the
  Social Work lookup and Nursing's Online Services (`mbn.hlb.state.mn.us`) recorded only a ShieldSquare hCaptcha
  challenge, and WebFetch got a 302 to it. No bot clause found, so `automation_allowed: unclear`,
  `status: needs-human`. Registry, docs/sources/mn-licensing-boards.md, catalog, access options and coverage updated.
  DECISION: discovery does not solve or bypass captchas; mn.gov and `*.hlb.state.mn.us` pages are treated as
  unreachable for automation, and their content comes only from search engine excerpts.
  NEEDS-HUMAN: order the board licensee lists that matter most (Dentistry $5 per license type; ask Medical Practice
  and Nursing for fees and recurring orders), or ask MNIT or the boards to allowlist MNdex past the ShieldSquare
  challenge.
  NEEDS-HUMAN: delete the uncommitted captures `captures/aelslagid-licenses/`, `captures/bosw-licenses/` and
  `captures/nursing-licenses/` (they hold only the challenge).
  Note: the parallel-search MCP and curl were not available to this session; only WebSearch and the web-fetch agent.
  Next: Part 2, Department of Commerce licenses (real estate, insurance, appraisers; PULSE and Sircon lookups),
  then MDH licensed facilities, MPCA facility permits and liquor licenses.
- 2026-12-07, Part 2 discovery: `commerce-licenses` (Department of Commerce: real estate, appraisers, insurance,
  collectors and other business licenses). The lookups run on Vertafore: the Sircon Minnesota License Inquiry
  Service, and PULSE (www.pulseportal.com), now a page linking to Sircon. Vertafore's terms allow only "personal,
  non-commercial use" and say "You must not use the Content to construct any kind of database without the prior
  express written permission of Vertafore", so `cost_model: non-commercial-only`, `automation_allowed: no`,
  `status: needs-human`; the inquiry service was never fetched. The PULSE home page was captured once before the
  terms were read (`captures/commerce-licenses/`). Registry, source doc, catalog, access options and coverage updated.
  NEEDS-HUMAN: ask the Commerce Licensing Unit (licensing.commerce@state.mn.us, 651-539-1599) whether it publishes
  or sells real estate, appraiser and insurance licensee lists, and on what reuse terms.
  Next: Part 2, MDH licensed facilities (health.state.mn.us directory), MPCA facility permits, liquor licenses
  (Alcohol and Gambling Enforcement) and city business licenses.
- 2026-12-07, Part 2 discovery: `mngeo-health-facilities` (MDH licensed health facilities). The MDH Health Care
  Provider Directory (every facility type, daily CSV) answers `pnpm capture` and WebFetch with 403. MnGeo publishes
  two layers built from it on the Geospatial Commons: Minnesota Hospitals (142 rows) and Licensed Nursing and
  Boarding Care Homes (359 rows), ArcGIS FeatureServers with facility name, address, phone, administrator, legal
  form and provider type, rebuilt annually. Terms: "Access Constraints: None" and an as-is disclaimer; the nursing
  layer cites a DHS disclaimer not yet read. `cost_model: free`, `automation_allowed: unclear`, `status: verified`,
  priority 3, stored (administrator names go to people_index). Samples, fixture, capture, source doc, registry,
  catalog, coverage and access options added.
  DECISION: Part 2 sources are mapped in docs/schema/normalized.md in one schema step at the end of Part 2
  discovery, as earlier Part 2 sources were.
  NEEDS-HUMAN: delete the uncommitted `captures/mdh-facilities/` (a 403 and ArcGIS Hub page assets, not data).
  Next: Part 2, MPCA facility permits (What's in My Neighborhood / environmental data), liquor licenses (Alcohol and
  Gambling Enforcement), city business licenses.
- 2026-12-07, Part 2 discovery: `mpca-wimn` (MPCA What's In My Neighborhood sites). 191,564 sites statewide on a
  Geospatial Commons FeatureServer (name, address, active flag, activities and programs, MPCA permit and
  registration numbers, NAICS title, point), plus the same data as CSV. The license lets users "use them for any
  purpose" if the metadata travels with them: `cost_model: free`, `automation_allowed: yes`, `status: verified`,
  priority 2, stored, weekly full refresh by 2000-row pages. MPCA's own WIMN API (with owner search) sits behind a
  Radware challenge, so ingestion uses the Commons copy. Sample, fixture, capture, source doc, registry, catalog and
  coverage added.
  Next: Part 2, liquor licenses (Alcohol and Gambling Enforcement), city business licenses (Minneapolis, Saint Paul
  open data), then CourtListener bulk files and the Part 2 schema and tool ideas.
- 2026-12-07, Part 2 discovery: `age-liquor-licenses` (DPS Alcohol and Gambling Enforcement, AGED Public Data
  Access). Every state liquor license (licensee, DBA, status, premises address, type code, expiry, issuing authority,
  county, change date) and each license's owners and officers, from a JSON POST (`_invoke/GetPage`) with paging and
  a one-day Change Date filter (38 licenses changed on 2026-12-04), so daily incremental fetch works. DPS terms have
  no bot or reuse clause (`automation_allowed: unclear`, `cost_model: free`), but the host runs a Radware bot
  manager: a Playwright session and one plain curl POST got data, the next plain POST got a 302 challenge
  (`validate.perfdrive.com`). Per the earlier captcha DECISION, discovery did not try to get past it:
  `status: needs-human`, priority 2. Samples (City, Change Date, owner officers), synthetic fixture, capture, source
  doc, registry, catalog, coverage and access options added.
  NEEDS-HUMAN: ask AGED (651-201-7507) for a scheduled export of liquor licenses and owners/officers, or for MNdex
  to be allowlisted on `https://app.dps.mn.gov/AGEDIS5/DataAccess/_invoke/GetPage`; then build the ingest chunk
  against `fixtures/age-liquor-licenses.json`.
  Next: Part 2, city business licenses (Minneapolis and Saint Paul open data), then CourtListener bulk files and the
  Part 2 schema and tool ideas.
- 2026-12-07, Part 2 discovery: `minneapolis-licenses` (City of Minneapolis open data). No general business-license
  layer exists. Three current CC0 ArcGIS layers: On_Sale_Liquor (641) and Off_Sale_Liquor (182), monthly, with
  license number, Hennepin PID, type, status, dates, business name, address and a lastUpdateDate; and
  Active_Rental_Licenses (23,320), weekly, with owner and applicant names and mailing addresses, units, tier and
  Hennepin PID (3 of 3 checked matched metrogis-parcels). `cost_model: free`, `automation_allowed: yes`,
  `status: verified`, priority 2, stored. The trade license layers (Plumber_Gas_Specific, Mechanical_Heating,
  Residential_Specialty) are stale, every row expired by 2024-12-01, so they are not ingested. Saint Paul's open data
  has only a Liquor_Licenses view frozen at 2025-07-01 (306 rows); its `Business` layer is a business-location map,
  not licenses. Samples, fixture, capture, source doc, registry, catalog and coverage added.
  DECISION: rental owner and applicant phone numbers and emails are published but not sampled or stored. Names and
  mailing addresses are enough for person search and joins, and leaving out contact details keeps MNdex clear of
  HARD RULE 6's limit on phone numbers and emails.
  Next: Part 2, Saint Paul licenses in the PAULIE (EnerGov) license search, then CourtListener bulk files and the
  Part 2 schema and tool ideas.
- 2026-12-07, Part 2 discovery: `saint-paul-licenses` (PAULIE license search, same EnerGov API as
  `saint-paul-permits`). `FilterModule: 10` lists 22,412 licenses: city business licenses (liquor, food, tobacco and
  other DSI licenses, with company, DBA, Minnesota tax ID, Ramsey PIN, status and dates) and trade competency cards
  (holder name from the card detail, company). `SearchModule: 10` with a `LicenseCriteria` application-date window
  filters (3,059 in November 2026, under the 10,000-row paging limit). License contacts answer 412, so owners are not
  public. 3 of 3 PINs matched metrogis-parcels. Same terms as the permits: `automation_allowed: unclear`,
  `cost_model: free`, `status: verified`, priority 2, stored. Samples, fixture, capture, source doc, registry,
  catalog, coverage and access options added.
  Next: Part 2, CourtListener bulk files (federal District of Minnesota and Minnesota appellate), then the Part 2
  schema and tool ideas.
- 2026-12-07, Part 2 discovery: `courtlistener` (Free Law Project bulk data). Quarterly public-domain CSV snapshots
  in S3 (`bulk-data/<type>-<date>.csv.bz2`; latest 2026-09-30): dockets 5.14 GB and opinion clusters 2.47 GB, every
  court in one file, bzip2. Columns checked against `scripts/make_bulk_data.sh` (dockets carry no party table; names
  only in `case_name_full`). Terms (read in a browser; plain clients get a CloudFront 403) forbid any FCRA use and
  ask products to get a commercial agreement for the REST API, which also needs a token (125 requests a day).
  `cost_model: free`, `automation_allowed: yes`, `status: needs-human`, priority 3: a Worker cannot read bzip2 and
  the files are all-courts. Synthetic fixture from the column lists (no sample: the session cannot run bzip2),
  source doc, registry, catalog, coverage and access options added.
  NEEDS-HUMAN: for court cases, either approve a bzip2 library for a resumable Worker reader of the quarterly
  CourtListener files (keeping only Minnesota court ids), or run a quarterly off-Worker filter that loads Minnesota
  dockets into D1; or ask Free Law Project about a commercial API agreement.
  Next: Part 2 schema (docs/schema/normalized.md mapping for every verified Part 2 source) and Part 2 tool ideas,
  then PART 2 DISCOVERY COMPLETE.
- 2026-12-07, Part 2 discovery: Part 2 schema and tool ideas. docs/schema/normalized.md now maps every verified
  Part 2 source (`mmb-transparency`, `minneapolis-licenses`, `saint-paul-licenses`, `mngeo-health-facilities`,
  `mpca-wimn`) and the two needs-human sources with fixtures (`age-liquor-licenses`, `courtlistener`): new tables
  business_licenses, license_contacts, environmental_sites, payments and court_cases (planned), three new
  contract_awards columns (`contract_type`, `starts_on`, `ends_on`) for state contracts, the Part 2 people_index roles,
  sizes (Parts 1 and 2 about 5.2 GB, one database) and joins. docs/tool-ideas.md has the Part 2 tools, ranked.
  DECISION: city and state business licenses go in a new business_licenses table, not in licenses, because Part 1's
  license_changes and lookup_license read licenses by its unique DLI number.
  DECISION: no businesses table. No free source publishes Secretary of State file numbers, so business_profile finds
  a business by name_norm across the Part 2 and Part 1 tables, as possible matches, joined only by a source's own id.
  Next: Part 2, the remaining metro counties and largest cities for business licenses (EnerGov license modules in
  Shakopee and Cottage Grove, Accela in Maplewood and Roseville, open data in Rochester, Duluth and Bloomington),
  then PART 2 DISCOVERY COMPLETE.
- 2026-12-07, Part 2 discovery: `shakopee-licenses` and `cottage-grove-licenses` (EnerGov license modules on the
  sites already used for permits; same API and body as `saint-paul-licenses`). Shakopee lists 5,807 licenses since
  2014 (rental, liquor, food, hemp, towing, right-of-way; dog licenses in ModuleName 9 are skipped), Cottage Grove
  9,007 (rental, liquor, CBD, massage, solicitors, peddlers). Both fit one full search pass under the 10,000-row
  paging limit, both carry the county PIN, and unlike Saint Paul both publish license contacts (names only).
  `automation_allowed: unclear` (same terms as their permit sources), `cost_model: free`, `status: verified`.
  Samples, fixtures, captures, source docs, registry, catalog, coverage, access options and the schema mapping added.
  Next: Part 2, business licenses in the remaining Accela and open-data cities (Maplewood, Roseville, Rochester,
  Duluth, Bloomington), then PART 2 DISCOVERY COMPLETE.
- 2026-12-07, Part 2 discovery: `maplewood-licenses` and `roseville-licenses` (Accela Licenses modules on the sites
  already used for permits). Both searches are public and use the permit grid's markup, so the Accela permit reader
  can read them one week at a time. Maplewood lists liquor, food, tobacco, cannabis and hemp, lodging, massage, motor
  vehicle, pawn, waste hauler, rental and contractor licenses (DBA and address, no PIN); Roseville has city contractor
  licenses and rental licenses and registrations. Counts not measured (the grid caps at 200+). Same terms as their
  permit sources: `automation_allowed: unclear`, `cost_model: free`, `status: verified`. Samples (search form,
  results page and a detail page read in Playwright), fixtures built from the permit fixture's markup, captures,
  source docs, registry, catalog, coverage, access options and schema mapping added.
  Next: Part 2, business licenses in open data for Rochester, Duluth and Bloomington, then PART 2 DISCOVERY COMPLETE.
- 2026-12-07, Part 2 discovery: `duluth-licenses` (ePlace EnerGov license module, same API as `shakopee-licenses`):
  7,864 licenses, the newest all rental. Same terms as `duluth-permits` ("Commercial use of the materials is
  prohibited without the written permission of the City of Duluth"): `cost_model: non-commercial-only`,
  `status: needs-human`, no fixture. Sample, source doc, registry, catalog, coverage and access options added.
  Web search was not permitted in this session, so Rochester and Bloomington were not checked for business-license
  data yet (their permit sources are Laserfiche and report pages with no license module).
  Next: Part 2, Rochester and Bloomington business licenses (city license pages, open data), then
  PART 2 DISCOVERY COMPLETE.
- 2026-12-07, Part 2 discovery: `rochester-licenses` and `bloomington-licenses`. Rochester's Accela site (the one
  `rochester-permits` names) has a public Licenses module with one type, R Rental Housing; the detail page (plain GET)
  has the owner with mailing address, managers with their management company, units, building type and the 6-digit
  parcel suffix. Same terms as `rochester-permits`: `automation_allowed: unclear`, `cost_model: free`,
  `status: verified`, priority 3. Dates typed into the masked date boxes in Playwright went to the Accela error page,
  as on Maplewood; a street search worked ("Showing 1-10 of 100+"). Bloomington publishes only license information
  pages and application forms (checked through its sitemap), no list, lookup or download: `status: skipped`.
  Samples, Rochester fixture, capture, source doc, registry, catalog, coverage, access options and schema mapping added.
  Web search was not permitted in this session; the city sites were read directly.
  Every Part 2 starting source and the metro counties and largest cities now have a final registry status, the
  schema maps every verified Part 2 source, and docs/tool-ideas.md has the Part 2 tools.
  Next: Part 2 build, starting with the business_licenses, license_contacts, environmental_sites and payments
  migration chunk.
PART 2 DISCOVERY COMPLETE
- 2026-12-07, Part 2 build: migration chunk. `migrations/0010_business.sql` creates business_licenses,
  license_contacts, environmental_sites and payments, adds `contract_type`, `starts_on` and `ends_on` (indexed) to
  contract_awards, and rebuilds people_index (SQLite cannot change a CHECK in place) so its role check accepts the
  Part 2 roles, keeping every row and index. court_cases waits for `courtlistener`. Both verifiers passed;
  `tests/migrations.test.ts` 35 passed. `pnpm lint` fails only on README.md and `src/ingest/energov-permits.ts`,
  both untouched by this chunk and committed earlier; fixed next as a separate chore.
  Next: Part 2 ingestion, starting with `mmb-transparency` (state contracts and payments).
- 2026-12-07, Part 2 build: `mmb-transparency` ingestion (`src/ingest/mmb-transparency.ts`, daily). Signs in as the
  Oracle BI guest, loads payments by payee for the prior and current budget years into payments, then the
  unfiltered contracts report into contract_awards (contract type and term), seeding state agencies and writing
  people_index `payment_payee` and `contract_payee` rows. Resumes across ticks from the step and last key written.
  Three verifiers passed (the first's four suggestions were applied); `tests/mmb-transparency.test.ts` and
  `tests/ingest-scheduler.test.ts` 33 passed, `pnpm lint`, both typechecks and `pnpm local:smoke` pass.
  DECISION: contracts are never marked removed, because the only working export stops at about 35,620 rows of all
  years; a contract it leaves out is missed, not withdrawn.
  DECISION: a blank payment amount or a Contract Id listed twice with different values fails the run (explicit
  errors), since either would silently store a wrong total.
  NEEDS-HUMAN: Oracle BI refuses user agents that do not look like a browser. Set SOURCE_USER_AGENT in the MNdex
  1Password item to start with a browser token and still name MNdex and your contact, for example
  `Mozilla/5.0 (compatible; MNdex/1.0; +mailto:<contact>)`, then check one tick's `mndex_status` for
  `mmb-transparency`. The build session could not test that form against the live site.
  Next: Part 2 ingestion, `minneapolis-licenses`.
- 2026-12-07, Part 2 build: `minneapolis-licenses` ingestion (`src/ingest/minneapolis-licenses.ts`, daily check).
  Reads the on-sale liquor, off-sale liquor and active rental license layers into business_licenses, rental owners
  and applicants with mailing addresses into license_contacts (phone and email never requested), and people_index
  `business_licensee`, `license_owner` and `license_applicant` rows. A full pass runs when any layer's edit date
  changes, resumes by OBJECTID across ticks, marks unseen licenses removed, and restarts if a layer is republished
  mid-pass. Both verifiers passed; `tests/minneapolis-licenses.test.ts` and `tests/ingest-scheduler.test.ts` 23
  passed, `pnpm lint`, both typechecks and `pnpm local:smoke` pass. One test was wrong (it fed 2-row pages without
  the more-rows flag, which the code reads as the last page, as `minneapolis-food-inspections` does) and was split
  into a flagged multi-page test and a 2,001-row no-flag test.
  DECISION: a liquor epoch date at exact UTC midnight keeps its UTC date; other values use the Central date. Older
  rows are stamped at UTC midnight (off-sale `issueDate` 1475539200000), newer ones at a Central time, so one rule
  would shift one group by a day.
  Next: Part 2 ingestion, `saint-paul-licenses`.
- 2026-12-07, Part 2 build: `saint-paul-licenses` ingestion (`src/ingest/saint-paul-licenses.ts`, daily). Searches
  PAULIE licenses by application-date window, splitting any window that reaches the 10,000-row limit: the last 45
  days each day, every date oldest first every 30 days and on the first load. Business licenses and competency cards
  go to business_licenses; each new or changed card's holder (card detail, at most 400 calls a run) goes to
  license_contacts and people_index `card_holder`; company and DBA to `business_licensee` and `business_dba` with
  `stp-business:<BusinessId>`. Unchanged rows are only marked seen. Three pre-test verifiers (an `Address.City` type
  error, an exact-10,000-row window, then coverage gaps and a page cut short by the detail-call limit, all fixed)
  and one post-test verifier (PASS). `tests/saint-paul-licenses.test.ts`, `tests/saint-paul-permits.test.ts` and
  `tests/ingest-scheduler.test.ts` 34 passed; `pnpm lint`, both typechecks and `pnpm local:smoke` pass. The
  coverage command for the new file needed approval this session and was not run.
  DECISION: live requests to PAULIE needed approval this session, so whether every license has an ApplicationDate
  and whether `ApplicationDateTo` includes its whole day stay unchecked. A full pass that sees fewer licenses than
  the unfiltered `LicensesFound` fails with both counts and marks nothing removed. The scheduler then keeps the old
  cursor and repeats the pass each tick until the counts match. That is loud and safe; if it fires, add a fallback
  (paging by license number) for the missing rows.
  DECISION: competency card addresses (the holder's company, often written `MPLS`) are stored but get no
  address_norm, so they never falsely join to parcels; only business licenses' Saint Paul premises are normalized.
  DECISION: `detail_url` is set only for business licenses (`#/businessLicense/<CaseId>`, the route seen in the
  Cottage Grove capture); the card page route is unconfirmed.
  Next: Part 2 ingestion, the next verified source in the registry without ingestion.
- 2026-12-07, Part 2 build: `mpca-wimn` ingestion (`src/ingest/mpca-wimn.ts`, weekly). Reads the MPCA What's In My
  Neighborhood layer on the Geospatial Commons by objectid across ticks into environmental_sites, with people_index
  `environmental_site` rows; `state_pin` is set at write time when exactly one live parcel has the site's
  `address_norm`. A live check showed the `*_list` fields use `; ` (the fixture assumed `, `; fixed), `site_id` is
  unique and whole, the flags are always `Y`/`N`, and the layer has no edit date, with objectids 1 to the row count.
  Both verifiers passed; `tests/mpca-wimn.test.ts`, `tests/ingest-scheduler.test.ts` and `tests/local-smoke.test.ts`
  28 passed, `pnpm lint`, both typechecks and `pnpm local:smoke` pass. One test was wrong (a 3-row page standing
  in for a full 2,000-row page) and now feeds 2,001 sites. The coverage command needed approval and was not run.
  DECISION: `source_as_of` is the pass's fetch time, since the layer publishes no edit date.
  DECISION: sites a pass did not see are marked removed only when the pass wrote at least as many sites as the
  layer's count; otherwise the next tick starts a new pass, because a republish renumbers objectids mid-pass.
  Next: Part 2 ingestion, `shakopee-licenses` and `maplewood-licenses` (priority 2), then the priority 3 sources.
- 2026-12-07, Part 2 build: `migrations/0011_license_contacts_other.sql` rebuilds license_contacts with an `other`
  role, which docs/schema/normalized.md already maps for Shakopee, Cottage Grove and Rochester contacts (rental
  managers and others, kept with `role_raw`) but 0010's CHECK lacked. Both verifiers passed;
  `tests/migrations.test.ts` 36 passed (a new test keeps a contact row through the rebuild), `pnpm lint`, both
  typechecks and `pnpm local:smoke` pass.
  Next: Part 2 ingestion, `shakopee-licenses`.
- 2026-12-07, Part 2 build: `shakopee-licenses` ingestion (`src/ingest/shakopee-licenses.ts` over the new
  per-site `src/ingest/energov-licenses.ts`, daily). Reads the whole EnerGov license search (SearchModule 1, 100 a
  page, sorted by number) into business_licenses, resuming by page across ticks. It skips dog licenses
  (ModuleName 9), fails on any other unknown module, and fetches public contacts only for new or changed licenses
  (at most 400 calls a run). Owner and applicant go to license_contacts and people_index (`license_owner`,
  `license_applicant`, `shakopee-energov:<GlobalEntityId>`, the same key as `shakopee-permits` contacts); rental
  managers and others go to license_contacts as `other`; company and DBA go to `business_licensee` and `business_dba`
  (`shakopee-energov-business:<BusinessId>`). Two pre-test verifiers (round 1: a wrong contact-call order in a test,
  fixed) and three post-test verifiers (rounds 1 and 2: branch coverage of the new file, closed with new tests; round 3
  PASS). `tests/shakopee-licenses.test.ts` and `tests/ingest-scheduler.test.ts` 28 passed, both new files at 100%
  coverage, `pnpm lint`, both typechecks and `pnpm local:smoke` pass.
  DECISION: a pass marks unseen licenses removed only when it saw as many stored plus skipped rows as `TotalFound`;
  a license added mid-pass with a lower number shifts a row past the pass. A short pass starts over from page 1 at the
  next tick (its start time then, so rows the short pass touched do not count). The third short pass in a row fails
  the run with both counts.
  DECISION: a placeholder `2999-01-01` expiry on pending licenses is stored as no expiry.
  Next: Part 2 ingestion, `maplewood-licenses` (priority 2), then `cottage-grove-licenses` (a thin site file over
  `energov-licenses.ts`, weekly) and the priority 3 sources.
- 2026-12-07, Part 2 build: `cottage-grove-licenses` ingestion (`src/ingest/cottage-grove-licenses.ts`, weekly), a
  site file over `src/ingest/energov-licenses.ts` with the Cottage Grove permit site's host, tenant, Washington PIN
  and `cottage-grove-energov` contact key. Both verifiers passed; `tests/cottage-grove-licenses.test.ts`,
  `tests/shakopee-licenses.test.ts` and `tests/ingest-scheduler.test.ts` 31 passed, the new file at 100% coverage,
  `pnpm lint`, both typechecks and `pnpm local:smoke` pass. At 9,007 licenses the search is near its 10,000-row
  limit; past it the run fails with the count, and the pass must then be split by `ApplicationDate` windows.
  Next: Part 2 ingestion, `maplewood-licenses` (priority 2), then the priority 3 sources.
- 2026-12-07, Part 2 build: `maplewood-licenses` ingestion (`src/ingest/maplewood-licenses.ts` over the new
  `src/ingest/accela-licenses.ts`, daily). Reads the Accela Licenses module one week of opened dates at a time, grid
  only, into business_licenses, writing only new or changed rows; `lblProjectName` as DBA (a `dba:` value split into
  name and DBA, a rental's street dropped), a massage therapist as licensee and license_contacts `holder`; people_index
  `business_licensee` and `business_dba`; `state_pin` at write time when one live parcel has the `address_norm`.
  `src/ingest/accela-permits.ts` now shares its search (`searchWindow`), grid (`gridRecords`) and passes
  (`runAccelaPasses`), with a per-site `module`; `addressNorm` reads the license grid's shortened directions (`No`,
  `Ea`). One pre-test verifier (format and stale docs, fixed) and three post-test verifiers (rounds 1 and 2: untested
  branches, closed with new tests; round 3 PASS). `tests/maplewood-licenses.test.ts`, `tests/maplewood-permits.test.ts`,
  `tests/roseville-permits.test.ts` and `tests/ingest-scheduler.test.ts` 42 passed, `pnpm lint`, both typechecks and
  `pnpm local:smoke` pass. The coverage command needed approval and was not run.
  DECISION: Application, License and Renewal records are each stored as a row; the grid has no link from an
  application's number to its license's, so "drop applications once a license exists" cannot be done reliably.
  DECISION: grid only, no detail page: the schema maps only grid fields, and it saves one request per record.
  DECISION: the first load starts at 2010-01-01, unchecked (live requests need approval this session); empty weeks
  cost one search each.
  DECISION: the `No`/`So`/`Ea`/`We` direction reading also applies to permit addresses; a Minnesota street whose
  first word is one of them is unlikely, and the permit grid spells directions out.
  Next: Part 2 ingestion, the priority 3 sources (`roseville-licenses` is a thin site file over
  `accela-licenses.ts`, with `lblProjectName` as the contractor's name).
- 2026-12-07, Part 2 build: `roseville-licenses` ingestion (`src/ingest/roseville-licenses.ts`, daily), a site file
  over `src/ingest/accela-licenses.ts`. A new `AccelaLicenseSite.projectName` says what the grid's project name column
  holds: Maplewood's DBA (`dba`) or Roseville's contractor name (`name`, still split on `dba`). The real Roseville
  license grid has no Date column, so `AccelaSearchSite.noDateColumn` lets `gridRecords` leave the opened date null
  there (no `applied_on`); every other site still fails on a missing or unreadable date. The synthetic fixture was
  corrected to the real grid's shape (expiration cells, no date cells). Two pre-test verifiers (the second after the
  date fix) and one post-test verifier passed; `tests/roseville-licenses.test.ts`, `tests/maplewood-licenses.test.ts`,
  `tests/maplewood-permits.test.ts`, `tests/roseville-permits.test.ts` and `tests/ingest-scheduler.test.ts` 47 passed,
  `pnpm lint`, both typechecks and `pnpm local:smoke` pass.
  DECISION: grid only, no detail page, as `maplewood-licenses`; the registry's earlier plan of detail pages is
  replaced, since the schema maps only grid fields.
  DECISION: the first load starts at 2010-01-01, unchecked (the form defaults to the last two years).
  Next: Part 2 ingestion, `rochester-licenses` (Accela, detail page for owner and managers) and
  `mngeo-health-facilities` (priority 3).
- 2026-12-07, Part 2 build: `rochester-licenses` ingestion (`src/ingest/rochester-licenses.ts`, daily), a site file
  over `src/ingest/accela-licenses.ts`, which gains an optional per-site `readDetail`: a new or changed grid row gets
  its detail page (at most 400 a run), whose units go to `units`, other application fields and the 6-digit parcel
  number to `details`, the owner with mailing address to license_contacts (`owner`; people_index `license_owner`) and
  each manager person and company to license_contacts (`other`, `Manager` and `Manager company`). Batches now split
  by statement count (250). Shared changes: `R Rental Housing` is `rental`; `Expired-First Warning`,
  `Expired-Final Warning` (expired) and `Terminated` (inactive) statuses; the Accela `addressNorm` also moves a leading
  abbreviated quadrant (`220 S BROADWAY AVE`) last. The synthetic fixture was corrected to the real pages (quadrant
  first, the Owner block's markup) and gained a search form. Three pre-test verifiers (round 1: a wrong expected
  key order in a test and a batch that could pass 250 statements; round 2: an ambiguous column in a test query and a
  lint error; round 3: untested batch split and contact branches, closed with new tests) and one post-test verifier
  (PASS). `tests/rochester-licenses.test.ts`, `tests/maplewood-licenses.test.ts`, `tests/roseville-licenses.test.ts`,
  `tests/maplewood-permits.test.ts`, `tests/roseville-permits.test.ts` and `tests/ingest-scheduler.test.ts` 57
  passed, `pnpm lint`, both typechecks and `pnpm local:smoke` pass. The coverage command needed approval and was not
  run.
  DECISION: a manager's person and company are two license_contacts rows, so the company name joins by `name_norm`;
  managers stay out of people_index, as the schema maps only the owner there.
  DECISION: the detail page is fetched only when the grid row changes, as for Accela permits; a manager change alone
  waits for the next grid change.
  DECISION: the first load starts at 2010-01-01, unchecked (the form defaults to 1994).
  Next: Part 2 ingestion, `mngeo-health-facilities` (priority 3).
- 2026-12-07, Part 2 build: `mngeo-health-facilities` ingestion (`src/ingest/mngeo-health-facilities.ts`, monthly).
  Reads both MnGeo layers (hospitals; nursing and boarding care homes) whole, one query each, into business_licenses
  (`health_facility`, keyed `<hfid>:<provider_type>`, provider type as type, legal form as `entity_form`, status
  `active`), the administrator to license_contacts (`administrator`) and people_index (`facility_administrator`), the
  name to people_index (`facility`); contacts and people rows are replaced only when the facility changes or returns.
  Facilities missing from both layers are marked removed; an empty layer, a layer past one 2000-row page or a
  facility listed twice fails the run. One pre-test verifier (FAIL: Biome formatting in the test file, fixed with
  `biome check --write`) and one post-test verifier (PASS). `tests/mngeo-health-facilities.test.ts` and
  `tests/ingest-scheduler.test.ts` 28 passed, `pnpm lint`, both typechecks and `pnpm local:smoke` pass. The coverage
  command needed approval and was not run.
  DECISION: `agency_id` and `county_fips` stay null, as the schema maps neither for this source.
  DECISION: a run out of budget keeps its start in the cursor and rewrites every facility next run (about 15 queries),
  rather than tracking a position, since both layers fit in one query each.
  Every verified Part 2 source now has ingestion; the needs-human ones (`sos-business-data`, `mn-licensing-boards`,
  `commerce-licenses`, `age-liquor-licenses`, `courtlistener`, `duluth-licenses`) wait on their NEEDS-HUMAN lines.
  Next: Part 2 tools in docs/tool-ideas.md rank order, starting with `business_profile`.
- 2026-12-07, Part 2 build: `business_profile` tool (`src/tools/business-profile.ts`, `mndex_business_profile`). One
  business by name (whole name or first words): business_licenses matched by name, DBA or a license_contacts name
  (`matched_by`), each with its published contacts; contracts (contract_awards by awardee, state contracts and bid
  awards); payments by budget year; DLI licenses; MPCA environmental sites; permits by contractor name. Each section
  has `more` past `limit` (up to 25), each row its source name, link and as-of date; all are possible matches. One
  pre-test verifier (PASS) and one post-test verifier (PASS; notes on thinner `more` and removed-row coverage for
  some sections, which follow the same tested pattern). `tests/business-profile.test.ts` and `tests/server.test.ts`
  14 passed, `pnpm lint`, both typechecks and `pnpm local:smoke` pass.
  DECISION: rows are not grouped into one entity; each carries its source's own id (`business_ref`, license number,
  `site_id`) so a caller can group them, and the notice says only those ids join rows. It reads the record tables
  directly rather than people_index, as each section needs its own row fields.
  Next: Part 2 tools, `state_contracts`.
- 2026-12-07, Part 2 build: `state_contracts` tool (`src/tools/state-contracts.ts`, `mndex_state_contracts`). State
  agency contracts (`mmb-transparency` rows in contract_awards) by payee name (whole name or first words, as possible
  matches), agency (exact name or words in its name), contract type words, amount range and start or end windows,
  sorted `newest` (start date) or `ending_soonest` (end date, the re-bid leads), undated contracts last, paged with a
  cursor tied to its sort; each with its agency name, source name, link and as-of date. One pre-test verifier (PASS)
  and two post-test verifiers (round 1 FAIL: CLAUDE.md and README.md did not name the tool, fixed; round 2 PASS).
  `tests/state-contracts.test.ts` and `tests/server.test.ts` 16 passed, `pnpm lint`, both typechecks and
  `pnpm local:smoke` pass.
  DECISION: only `mmb-transparency` rows, since the other contract_awards sources are bid awards that
  `mndex_contract_awards_for` already serves.
  Next: Part 2 tools, `new_business_licenses`.
- 2026-12-07, Part 2 build: `new_business_licenses` tool (`src/tools/new-business-licenses.ts`,
  `mndex_new_business_licenses`). Business licenses dated on or after `since` by issue date (default), application
  date, `first_seen` (new to MNdex) or `changed` (new or changed, the alert feed), filtered by city, county FIPS,
  category, license type or subtype words and status, newest first, with each license's published contacts, its
  first-seen and changed stamps, source name, link and as-of date; the cursor is tied to its date kind. The business
  license row shape and contacts lookup moved from `business-profile.ts` to the shared `src/tools/business-licenses.ts`
  (as `permits.ts`), with `business_profile` output unchanged. One pre-test verifier (PASS; a note that the city
  description says "exact name" while the match ignores case, kept to match `new_permits`) and one post-test verifier
  (PASS). `tests/new-business-licenses.test.ts`, `tests/business-profile.test.ts` and `tests/server.test.ts` 21
  passed, `pnpm lint`, both typechecks and `pnpm local:smoke` pass.
  Next: Part 2 tools, `search_business_licenses`.
- 2026-12-07, Part 2 build: `search_business_licenses` tool (`src/tools/search-business-licenses.ts`,
  `mndex_search_business_licenses`). Business licenses by licensee, DBA or published contact name (whole name or
  first words, as possible matches, with `matched_by`), license number (case ignored), street address and city
  (`address_norm`), parcel id, city, county FIPS, category, type or subtype words and status; at least one is needed.
  Active licenses first, then in load order, paged with a cursor; each with its published contacts, source name,
  link and as-of date. One pre-test verifier (PASS; notes on the cursor length and the word "exact" for the
  license number, the second fixed) and one post-test verifier (PASS). `tests/search-business-licenses.test.ts` and
  `tests/server.test.ts` 16 passed, `pnpm lint`, both typechecks and `pnpm local:smoke` pass. README.md's read-tool
  count was stale (twelve) and is now fifteen.
  DECISION: removed licenses stay out, as in `new_business_licenses`; the tool lists only current ones.
  Next: Part 2 tools, `vendor_payments`.
- 2026-12-07, Part 2 build: `vendor_payments` tool (`src/tools/vendor-payments.ts`, `mndex_vendor_payments`). What
  the state paid each payee in a budget year (`mmb-transparency` rows in payments), ranked by yearly total
  (`largest`, default) or latest year first (`newest`), filtered by payee name (whole name or first words, as
  possible matches), budget year and a minimum amount; unknown amounts sort last, refunds before them; paged with
  a row-value cursor tied to its sort; each with its payer, source name, link and as-of date. One pre-test verifier
  (PASS) and two post-test verifiers (round 1 FAIL: the as-of fallback was untested, fixed with a seeded row with no
  source_as_of; round 2 PASS). `tests/vendor-payments.test.ts` and `tests/server.test.ts` 15 passed, `pnpm lint`,
  both typechecks and `pnpm local:smoke` pass.
  Next: Part 2 tools, `environmental_sites`.
- 2026-12-07, Part 2 build: `environmental_sites` tool (`src/tools/environmental-sites.ts`,
  `mndex_environmental_sites`). MPCA sites (`mpca-wimn`) by site name (whole name or first words, as possible
  matches), street address and city (`address_norm`), parcel id, city, county name ("County" dropped), program or
  activity words, or the active flag; active sites first, then by name, paged with a row-value cursor; each with its
  address, activity, activities, programs, program codes and MPCA ids (JSON lists parsed), industry, institutional
  control flag, location, source name, link and as-of date. One pre-test verifier (PASS; a note that a 300-character
  cursor limit could cut a long name, raised to 1000) and one post-test verifier (PASS; 100% coverage of the new file).
  `tests/environmental-sites.test.ts` and `tests/server.test.ts` 15 passed, `pnpm lint`, both typechecks and
  `pnpm local:smoke` pass.
  Next: Part 2 tools, `person_records` extended to the Part 2 roles.
- 2026-12-07, Part 2 build: `person_records` extended to the Part 2 roles (`src/tools/person-records.ts`). The role
  filter takes the ten Part 2 roles (business licensee and DBA, license owner, officer and applicant, card holder,
  facility administrator, contract and payment payee, environmental site); matches on business_licenses, payments and
  environmental_sites carry a record summary, and state contract summaries add contract type, start and end dates.
  `contract_payee` and `payment_payee` rows also match the given name with its last word first (SWIFT lists people
  as LAST FIRST); each match says `matched_by` (`name` or `name_last_word_first`). `case_party` stays out until
  `courtlistener` is unblocked. One pre-test verifier (FAIL: one test line too long for Biome, fixed with
  `biome check --write`) and one post-test verifier (PASS; its shell was blocked, so it reviewed by reading; the
  pre-test verifier ran the test file, 7 passed). `tests/person-records.test.ts` and `tests/server.test.ts` 15
  passed, `pnpm lint`, both typechecks and `pnpm local:smoke` pass.
  Next: Part 2 tools, `rental_licenses`.
- 2026-12-07, Part 2 build: `rental_licenses` tool (`src/tools/rental-licenses.ts`, `mndex_rental_licenses`). City
  rental licenses (business_licenses `rental`) by owner, DBA or published contact name (whole name or first words, as
  possible matches, with `matched_by`; the name match `nameSearch` is now exported from
  `search-business-licenses.ts`), street address and city, parcel id, city, county FIPS, minimum units and status;
  most units first, licenses with no unit count last, paged with a `<units>|<id>` cursor; each with its published
  contacts, the parcel's owner, taxpayer, market value and units where the parcel is loaded, source name, link and
  as-of date. Migration `0012_business_licenses_units.sql` adds the `(category, units, id)` index for that order.
  One pre-test verifier (FAIL: Biome import order and line length, fixed with `biome check --write`) and one post-test
  verifier (PASS). `tests/rental-licenses.test.ts`, `tests/server.test.ts` and `tests/search-business-licenses.test.ts`
  23 passed, `pnpm lint`, both typechecks and `pnpm local:smoke` pass.
  Next: Part 2 tools, `court_cases_for` (waits for `courtlistener`, needs-human), then the Part 2 done check.
- 2026-12-07, Part 2 build: `property_profile` shows Part 2 records on a parcel (`src/tools/property-profile.ts`).
  Two new sections, `business_licenses` (with published contacts; current ones first, then newest issued or applied)
  and `environmental_sites` (active ones first, then by name), matched by the parcel's state_pin or address like
  permits and inspections, each row with `matched_by`, source name, link and as-of date; `toSite` is now exported
  from `environmental-sites.ts`. One pre-test verifier (FAIL: a wrong `more` expectation for sites under `limit: 1`,
  where only the first parcel is found, and a Biome format error; both fixed) and one post-test verifier (PASS).
  `tests/property-profile.test.ts`, `tests/environmental-sites.test.ts` and `tests/server.test.ts` 24 passed,
  `pnpm lint`, both typechecks and `pnpm local:smoke` pass.
  Next: the Part 2 done check.
- 2026-12-07, Part 2 done check. Every verified Part 2 source has ingestion (logged 2026-12-07 after
  `mngeo-health-facilities`); the needs-human sources wait on their NEEDS-HUMAN lines. Every Part 2 tool in
  docs/tool-ideas.md is registered (`business_profile`, `state_contracts`, `new_business_licenses`,
  `search_business_licenses`, `vendor_payments`, `environmental_sites`, `person_records` with the Part 2 roles,
  `rental_licenses`, and `property_profile`'s Part 2 sections) except `court_cases_for`.
  BLOCKED: `court_cases_for`: its only source, `courtlistener`, is needs-human (bzip2 bulk files Workers cannot read;
  see the NEEDS-HUMAN line for court cases above), so court_cases has no rows to query.
  DECISION: no court_cases migration yet; an empty table with no ingestion would be dead schema. It comes with the
  `courtlistener` ingestion once the owner approves a route, along with `court_cases_for` and the `case_party` role in
  `person_records`.
PART 2 COMPLETE
- 2026-12-07, Part 3 discovery: `dnr-lakefinder` (DNR LakeFinder). JSON endpoints on maps.dnr.state.mn.us:
  `search.cgi` (by name, county or DOW id; a county search lists every basin with morphology, fish and invasive
  species and a flag per report: Hennepin 377 basins, 89 surveyed), `detail.cgi?type=lake_survey` (every survey with
  catch summaries, lengths and narrative), ice in/out and water level CSVs, water accesses; stocking and fish
  consumption are server-rendered HTML. Captured (`pnpm capture` and a Playwright session) and sampled.
  needs-human, `cost_model: non-commercial-only`: the DNR's site terms allow personal and fair use and say "For
  commercial uses ... permission is required"; its commercial-use page asks for a signed Data License Agreement (no
  fee stated, five-year term, attribution, no resale of the data as such). Added to docs/access-options.md.
  DECISION: DNR web data is out of scope for the free version until the owner signs that agreement, since MNdex is
  sold (FREE VERSION: anything needing a permission request or agreement). The form says a DNR dataset's own license
  prevails, so each DNR source (Geospatial Commons layers included) is checked on its own metadata.
NEEDS-HUMAN: sign the DNR Data License Agreement for LakeFinder data (lake list, surveys, ice, water levels,
  accesses): fill in https://files.dnr.state.mn.us/eco/lakemapping/agreement.pdf and submit it as
  https://www.dnr.state.mn.us/aboutdnr/data-requests-commercial-use.html describes; then set `dnr-lakefinder` to
  verified so the build can store it.
  Next: Part 3 discovery, DNR Geospatial Commons lake, park and stocking layers (their own metadata licenses).
- 2026-12-07, Part 3 discovery: `dnr-commons` (DNR recreation layers on the Geospatial Commons: 3,025 public water
  access sites, 83 state park and recreation area units, state trails, forest campgrounds, WMA facilities). Free
  FeatureServers, sampled, but their metadata says use is "constrained only by the DNR GIS Data License Agreement"
  and the DNR commercial-use form covers Commons datasets, so needs-human with the same agreement as
  `dnr-lakefinder` (one form can list both). DNR fishing regulations, seasons and stocking reports are DNR web
  pages under the same site terms, so they wait on the same agreement; not captured separately.
  Next: Part 3 discovery, MnDOT road conditions and construction (511).
- 2026-12-07, Part 3 discovery: `mndot-511` and `mndot-wzdx` (MnDOT road conditions, closures and construction).
  511mn.org is a CARS app whose `api-511x-mn.carsprogram.org/events/map-features` returns every active event
  statewide (681 on 2026-12-07, 5.4 MB GeoJSON, max-age 30): verified, live, `automation_allowed: unclear` (no
  terms, reuse or bot clause found; no robots.txt), `cost_model: free`; the official CARS XML feeds need a login
  requested from Castle Rock (better_route, docs/access-options.md). The MnDOT feed hub also links a WZDx 4.0
  work-zone feed with no login (`mn.carsprogram.org/carsapi_v1/api/wzdx`, 123 work zones, CC0 public domain in its
  header): verified, live. Captured, sampled, fixtures written.
  Next: Part 3 discovery, Metropolitan Council transit (GTFS and real time).
- 2026-12-07, Part 3 discovery: `metro-transit` (Metro Transit NexTrip v2 and GTFS). No key: departures by stop
  (`/nextrip/{stop_id}`), routes (144), agencies (9, including Minnesota Valley, Maple Grove, Plymouth, SouthWest
  Transit), directions, stops by route or street, vehicles, shapes; GTFS zip 15.2 MB. No license, terms or rate
  limit published (automation_allowed unclear, cost_model free); the Met Council's Commons transit layers are
  public domain under Minn. Stat. ch. 13. Verified, live; samples (spec, one stop, routes) and fixture written.
  Next: Part 3 discovery, MDE school report cards and enrollment.
- 2026-12-07, Part 3 discovery: `mde-schools` and `mde-report-card` (MDE). The Report Card (rc.education.mn.gov)
  and education.mn.gov answer scripts with a Radware hCaptcha challenge, and public.education.mn.gov
  (Data Reports and Analytics) timed out on connect, so `mde-report-card` is needs-human (no terms readable, no fee
  seen; better route: the owner's download of MDE's yearly files or an allowlist; added to docs/access-options.md).
  MDE's school layers on the Geospatial Commons are free FeatureServers whose license grants "the right to use it
  for any purpose": 5,904 school program locations (grades, address, NCES id), 1,184 school buildings, 329 district
  boundaries and 776 attendance areas naming the schools that serve each area. Verified, live; samples and fixture
  written.
  Next: Part 3 discovery, NCES Common Core of Data (Minnesota school enrollment, the free route around the
  Report Card captcha).
- 2026-12-07, Part 3 discovery: `nces-ccd` (NCES EDGE school and district characteristics on ArcGIS Online).
  2,781 Minnesota public schools and 329 districts for 2024-2025, with enrollment by grade, sex and race, teacher
  FTE, student/teacher ratio and lunch eligibility; public domain (item license: data.gov open licenses), no key.
  `NCESSCH` joins `mde-schools` `fed_schnum`. Verified, live; samples and fixture written. The Urban Institute
  Education Data Portal has the same data under ODC-By, but its robots.txt disallows `/api/`; not used.
  Next: Part 3 discovery, MPCA air and water quality.
- 2026-12-07, Part 3 discovery: `mpca-air` and `mpca-impaired-waters` (MPCA air and water quality).
  pca.state.mn.us answered curl and headless Chrome with a Radware hCaptcha challenge (captures/mpca-air), so air
  quality comes from EPA AirNow's public `reportingarea.dat` (no key, 960 KB, rewritten several times an hour):
  MPCA's current and yesterday's AQI and its daily forecasts with discussion text for 17 Minnesota reporting areas.
  Verified, live, `automation_allowed: unclear`, `cost_model: free`. Water quality: the EPA-approved 2024 impaired
  waters list on the Geospatial Commons (1,745 lakes, 2,103 stream reaches, 9 beaches, wetlands; "Use Constraints:
  None"); lake `auid` is the DNR lake id. Verified, live. Samples and fixtures written.
  DECISION: `mpca-air` is verified, not needs-human: the files are public with no fee, key or bot clause, and the
  AirNow guidelines are display rules (unaltered values, credit, "preliminary" label) plus a form to return, not a
  license grant; the tool follows the display rules and the owner sends the form.
  NEEDS-HUMAN: sign the AirNow Data Exchange Guidelines form (https://docs.airnowapi.org/docs/DataUseGuidelines.pdf)
  and email it to dmc@airnowtech.org, and tell the MPCA Data Desk (datadesk.mpca@state.mn.us) that MNdex shows its
  AQI and forecasts, before `mpca-air` goes live in a tool.
  Next: Part 3 discovery, public meeting agendas and minutes (state, metro counties, largest cities).
- BLOCKED: Part 3 public meetings, Legistar (Saint Paul first): `https://webapi.legistar.com/v1/stpaul/events`,
  `/v1/stpaul/bodies`, `https://stpaul.legistar.com/robots.txt` and (headless Chrome) `/Calendar.aspx` all returned
  `403` with an Akamai "Access Denied ... Reference #18.b4923a17..." page, with and without a browser user agent.
  Backing off per HARD RULE 5; retry Legistar in a later session. Nothing kept.
  Next: Part 3 discovery, public meetings on non-Legistar sites (Minneapolis LIMS, metro county agenda portals,
  the state's public meeting calendars), then Secretary of State elections.
- BLOCKED: Part 3 public meetings, Minneapolis LIMS: headless Chrome on
  `https://lims.minneapolismn.gov/Calendar/citycouncil/upcoming` got `403` and a Cloudflare challenge
  (`/cdn-cgi/challenge-platform/...`). Nothing kept; retry later or look for the city's open-data meeting feed.
  Next: Part 3 discovery, metro county agenda portals and state meeting calendars, then Secretary of State
  elections.
- 2026-12-07, Part 3 discovery: `civicplus-agendas` (CivicPlus Agenda Center, county and city meetings).
  Legistar (Hennepin, Ramsey) still answers 403. Of the metro counties and largest cities, four CivicPlus sites
  have a populated `/AgendaCenter`: Washington County (6 bodies, 98 rows this year), Anoka County (12 bodies, 119),
  Maple Grove (11 bodies, 107) and St. Cloud (1 board, 4). Each row has the body, meeting date, title, agenda PDF
  and minutes PDF; earlier years come one category at a time from `POST /AgendaCenter/UpdateCategoryList`.
  robots.txt allows `/AgendaCenter` (Crawl-delay 10); "All rights reserved" with no reuse grant, so
  `automation_allowed: unclear`, `cost_model: free`. Verified, stored. Captured, sampled, fixture written.
  DECISION: one registry entry for every CivicPlus Agenda Center site, since the HTML is identical and the reader
  needs only host, agency and county per site; a new site is a config line, not a new source.
  Not covered: Apple Valley, Blaine, Burnsville and Lakeville (empty Agenda Centers), Minnetonka, Plymouth,
  Eden Prairie and Carver County (Cloudflare challenge), Dakota and Scott counties and the other large cities
  (no Agenda Center).
  Next: Part 3 discovery, the state's public meetings (Legislature schedules, state boards' meeting notices), then
  Secretary of State elections.
- 2026-12-07, Part 3 discovery: `leg-schedule` (Minnesota Legislature combined meeting calendar). `/cal?d1=<day>`
  lists each day's House, Senate and joint meetings, and `/cal_details?id=<item>` gives room, chair, agenda text
  and bills with authors. 28 meetings on 2026-03-17; none in the December interim. No terms or disclaimer page
  exists on any Legislature site and robots.txt allows `/cal`, so `automation_allowed: unclear`,
  `cost_model: free`. Verified, stored. Captured, sampled, fixture written.
  Next: Part 3 discovery, state boards' meeting notices (the State Register's meeting notices or mn.gov public
  meetings), then Secretary of State elections.
- 2026-12-07, Part 3 discovery: state boards' meetings come from `state-register`'s Official Notices section
  (issue 51:22, SR 707-709: a State Board of Investment meeting notice, a DEED public hearing, three other
  notices). Same layout as the bid sections `src/ingest/state-register.ts` already parses, so it is a Part 3
  addition to that source, not a new one; documented in docs/sources/state-register.md and coverage.
  Next: Part 3 discovery, Secretary of State election results and polling places.
- 2026-12-07, Part 3 discovery: `sos-election-results` (SOS election results and polling places). The results
  media files (`electionresultsfiles.sos.mn.gov/20261103/*.txt`: U.S. Senate and House, Governor, legislature,
  county, local, judicial, all races by precinct, precinct stats) download with no challenge;
  `electionresults.sos.mn.gov`, `pollfinder.sos.mn.gov` and `sos.mn.gov` answer with a Radware challenge.
  Samples saved, then the terms were checked: needs-human.
  DECISION: the SOS site terms ("data scraping and data collection by Users, either with or without the use of
  'bots' ... is strictly prohibited", quoted for `sos-business-data`) are taken to cover the results files on its
  subdomain, so `automation_allowed: no`, `status: needs-human`, and nothing more is fetched. Samples fetched
  before the check are kept, as with `sos-business-data`.
  NEEDS-HUMAN: ask the SOS Elections Division (https://www.sos.mn.gov/elections-voting/) for the exemption its
  terms name, so MNdex may download the election results media files and polling place data automatically.
  Next: Part 3 discovery, check every registry entry for Part 3 has a final status, update docs/schema/normalized.md
  and docs/tool-ideas.md for Part 3, then PART 3 DISCOVERY COMPLETE.
- BLOCKED: Part 3 public meetings, Legistar retry: `https://webapi.legistar.com/v1/{hennepin,ramseycounty,stpaul}/bodies`
  and the control `v1/seattle/bodies` all answer `500` ("A network-related or instance-specific error occurred while
  establishing a connection to SQL Server"), and `https://stpaul.legistar.com/Calendar.aspx` still `403`. Dakota
  County's meetings page links `https://dakota.legistar.com/Calendar.aspx`, so Dakota is behind the same block.
  Retry Legistar in Part 3 build; a `legistar-meetings` source would cover Hennepin, Ramsey, Dakota and Saint Paul.
- 2026-12-07, Part 3 discovery: every Part 3 registry entry has a final status (verified: `mndot-511`,
  `mndot-wzdx`, `metro-transit`, `mde-schools`, `nces-ccd`, `mpca-air`, `mpca-impaired-waters`,
  `civicplus-agendas`, `leg-schedule`; needs-human: `dnr-lakefinder`, `dnr-commons`, `mde-report-card`,
  `sos-election-results`; `state-register` Official Notices added to the Part 1 source). docs/schema/normalized.md
  adds meetings and meeting_bills, the live sources' mapping, live_cache sizing and Part 3 joins (all parts about
  5.4 GB, one database). docs/tool-ideas.md adds the Part 3 tools: road_conditions, road_construction,
  upcoming_meetings, school_info, transit_departures, air_quality, impaired_waters, bill_hearings.
  DECISION: Part 3 discovery is complete with the metro meeting gaps above recorded as BLOCKED (Legistar, LIMS,
  Cloudflare challenges); one more retry belongs in the build, not another discovery pass.
  Next: Part 3 build, starting with the meetings migration.

PART 3 DISCOVERY COMPLETE
- 2026-12-07, Part 3 build: meetings migration (`migrations/0013_meetings.sql`): `meetings` with provenance, the
  `chamber` enum and indexes on `meeting_date` and `(agency_id, meeting_date)`, and `meeting_bills` (cascades with
  its meeting, indexed on `(bill, session_year)`), as docs/schema/normalized.md defines them. Tests in
  tests/migrations.test.ts. Both verifiers passed. Before it, commit 4bc347d fixed a YAML parse error and fixture
  formatting from Part 3 discovery that failed `pnpm lint`.
  Next: Part 3 build, `leg-schedule` ingestion.
- BLOCKED: Part 3 build, `leg-schedule` ingestion: committed as e41cf05 `wip(blocked)` and reverted in f9956b8 after
  the first review and three fix rounds. Fixed along the way: Biome format, bills replaced in the upsert's batch
  (a split batch could leave stale bills), a non-calendar page (no `id="calendar_anchor"`) now throws instead of
  marking the day removed, the resume test's budget, and branch coverage in `parseBills`. Tests passed
  (21, `tests/leg-schedule.test.ts` and `tests/ingest-scheduler.test.ts`), lint and typecheck clean. Open finding
  from the last verifier: `oneLine`'s `?? null` in `src/ingest/leg-schedule.ts` is likely never reached by the tests
  (no empty author, title, `h3` or time divider), which would fail `pnpm test:coverage`'s 100% branches.
  Next: retry `leg-schedule` ingestion as a new chunk from e41cf05 with a test for empty cells, then
  `civicplus-agendas` and the `state-register` Official Notices into meetings, then the Part 3 tools.
- 2026-12-07, Part 3 build: `leg-schedule` ingestion, retried as a new chunk from e41cf05 with a test for empty
  cells (blank time divider, committee heading, bill author and title), which closed the open coverage finding.
  DECISION: retried once rather than leaving the source blocked, since the one open finding was a missing test, not
  a design problem. Both verifiers passed; 22 tests, lint, typechecks and `pnpm local:smoke` pass. A per-file
  coverage run needs a permission this unattended run does not have; `pnpm test:coverage` runs at the end of
  Part 3. This supersedes the BLOCKED entry above.
  Next: Part 3 build, `civicplus-agendas` ingestion, then the `state-register` Official Notices into meetings, then
  the Part 3 tools.
- 2026-12-07, Part 3 build: `civicplus-agendas` ingestion (`src/ingest/civicplus-agendas.ts`): one `/AgendaCenter`
  page per site a day (Washington and Anoka counties, Maple Grove, St. Cloud) into meetings, keyed `<host>/<id>`;
  the heading note (Amended, Posted) is hashed, so amended agendas and new minutes count as changes; a row gone
  from its category's shown year gets `removed_at`. Both layouts (group `h2` with category `h3`, and `h2` alone)
  are read. Tests in tests/civicplus-agendas.test.ts.
  DECISION: no backfill of earlier years through `UpdateCategoryList`; the planned tools read upcoming and recent
  meetings, and the backfill would cost about 80 requests at a 10-second crawl delay.
  DECISION: the third pre-test verifier failed only on Biome formatting, which VERIFICATION step 4 fixes, so the
  chunk went on to the checks instead of being blocked. Earlier rounds fixed an untested empty-heading fallback
  (now throws) and removed an untested duplicate-row skip. The after-tests verifier passed; 16 tests, lint,
  typechecks and `pnpm local:smoke` pass.
  Next: Part 3 build, `state-register` Official Notices into meetings, then the Part 3 tools.
- 2026-12-07, Part 3 build: `state-register` Official Notices into meetings (`src/ingest/state-register.ts`):
  `parseIssue` also reads the Official Notices section; a notice whose title names a meeting or hearing and whose
  body prints a date after a meeting word becomes a meetings row (keyed like a bid notice plus the meeting date,
  time nearest the date, agency as `body`, the body as `agenda_text`, the page link as `detail_url`), written in
  the same batch as the issue's bids. Tests in tests/state-register.test.ts.
  DECISION: layout errors (a heading with no agency, text before any title) skip the line in Official Notices and
  stay errors in the bid sections, so an odd notice never stops bid ingestion. The section's layout was not checked
  against a live issue: mn.gov's robots.txt visit time (00:00 to 12:00 UTC) had passed; the first weekly run
  checks it, and `mndex_status` shows any error.
  Both verifiers passed; 17 tests, lint, typechecks and `pnpm local:smoke` pass.
  Next: Part 3 build, the Part 3 tools (docs/tool-ideas.md), starting with upcoming_meetings.
- 2026-12-07, Part 3 build: `mndex_upcoming_meetings` (`src/tools/upcoming-meetings.ts`): meetings from a date
  (default today in Minnesota) onward, soonest first, with each meeting's bills, filtered by body name, title or
  agenda words, date window, chamber, county FIPS or city, paged by `(meeting_date, id)`. Tests in
  tests/upcoming-meetings.test.ts. The first pre-test verifier found leaked bill ids and a test seeding bug (fixed);
  the second failed only on Biome formatting, which VERIFICATION step 4 fixed, as for `civicplus-agendas`. The
  after-tests verifier passed; 14 tests, lint, typechecks and `pnpm local:smoke` pass.
  DECISION: the stored tools (`upcoming_meetings`, then `bill_hearings`) come before the live ones despite their
  rank, since they need no live_cache fetch code; the live tools follow in rank order.
  Next: Part 3 build, `bill_hearings`, then `road_conditions` (the first live tool, with the live_cache helper).
- 2026-12-07, Part 3 build: `mndex_bill_hearings` (`src/tools/bill-hearings.ts`): every committee agenda a bill
  (HF or SF number, normalized to the stored `HF1316` form) is on, earliest first, by session year or from a date.
  The meeting row shape, bills lookup and `(meeting_date, id)` paging moved into `src/tools/meetings.ts`, shared with
  `mndex_upcoming_meetings`. Tests in tests/bill-hearings.test.ts. The first pre-test verifier failed only on a
  CLAUDE.md line Biome flagged (fixed); the second and the after-tests verifier passed; 19 tests (with
  tests/upcoming-meetings.test.ts and tests/server.test.ts), lint, typechecks and `pnpm local:smoke` pass.
  Next: Part 3 build, `road_conditions` (`mndot-511` live, the first live tool, with the live_cache helper), then the
  other live tools in rank order.
- 2026-12-07, Part 3 build: `mndex_road_conditions` (`src/tools/road-conditions.ts`), the first live tool: fetches
  MnDOT 511's statewide events list at call time, filters by route, words (a city name) or a point and radius, hides
  normal driving conditions unless asked, most severe first, offset paging, each answer page kept 60 seconds in
  live_cache. The shared live helper `src/tools/live.ts` (`fetchLiveJson`, `cachedAnswer`) and `LIVE_SOURCE_INFO` in
  `src/tools/sources.ts` serve the later live tools. Tests in tests/road-conditions.test.ts.
  DECISION: no county filter: 511 events carry only the state FIPS (27), and a county needs boundaries MNdex does not
  store; words and a point cover it. docs/tool-ideas.md updated.
  Both verifiers passed; 19 tests (with tests/server.test.ts and tests/bill-hearings.test.ts), lint, typechecks and
  `pnpm local:smoke` pass. Per-file coverage needs a permission this run lacks; `pnpm test:coverage` runs at the end.
  Next: Part 3 build, `road_construction` (`mndot-wzdx` live plus 511 construction events).
- 2026-12-07, Part 3 build: `mndex_road_construction` (`src/tools/road-construction.ts`): live over MnDOT's WZDx
  feed, filtered by route, words, status, a Minnesota-time date window or a point and radius, soonest start first,
  offset paging, each answer page kept 15 minutes in live_cache. The shared live pieces (point math, route and
  words matching, paging, input properties) moved from `road-conditions.ts` into `src/tools/live.ts`, and the test
  fetch mock into tests/live.ts. Tests in tests/road-construction.test.ts.
  DECISION: WZDx only; 511's construction events are the same CARS events and already show in `road_conditions`.
  No county filter: the feed has no county field; a point covers it. docs/tool-ideas.md updated.
  The first pre-test verifier failed on Biome formatting and an untested `types_of_work` fallback (both fixed, plus
  tests for a null body and the default radius); the second and the after-tests verifier passed. 20 tests (with
  tests/road-conditions.test.ts and tests/server.test.ts), lint, typechecks and `pnpm local:smoke` pass.
  Next: Part 3 build, `school_info` (`mde-schools` and `nces-ccd` live), then `transit_departures`.
- 2026-12-07, Part 3 build: `mndex_school_info` (`src/tools/school-info.ts`): live over MDE's school program
  locations (public and nonpublic), filtered in the ArcGIS where clause by name, city, county, district and type
  (inputs limited to letters, digits, spaces and `.'-`; quotes doubled), or a point and radius; the page's public
  schools get NCES enrollment, teachers and lunch counts joined on the 12-digit NCES id; with a point the answer
  also names the district and attendance-area schools serving it. Each answer page is kept a day in live_cache.
  `tests/live.ts`'s `mockFetch` now passes the URL to the answer. Tests in tests/school-info.test.ts.
  DECISION: name order with each school's distance, not nearest first, so paging stays on the server
  (`resultOffset`, limit plus one for `next_cursor`, no total); a smaller radius narrows a point search.
  Both verifiers passed (their minor notes taken: a dead branch dropped, the radius keyed only with a point); 27
  tests (with tests/server.test.ts and the two road tool tests), lint, typechecks and `pnpm local:smoke` pass.
  Per-file coverage needs a permission this run lacks; `pnpm test:coverage` runs at the end.
  Next: Part 3 build, `transit_departures` (`metro-transit` live).
- 2026-12-07, Part 3 build: `mndex_transit_departures` (`src/tools/transit-departures.ts`): live over Metro
  Transit NexTrip `/nextrip/{stop_id}`: the stop, its alerts and its departures (route, direction, destination,
  time, real-time flag, gate, terminal, agency, trip) in NexTrip's order, optionally one route by number or name,
  each answer kept 30 seconds in live_cache. Tests in tests/transit-departures.test.ts.
  DECISION: departures by stop number only. Stops by street (`/nextrip/stopid/{street}`) was never sampled and the
  spec gives only a string map, so its shape is unknown; it waits on a sample. docs/tool-ideas.md updated.
  Both verifiers passed (their wording notes taken: no "soonest first" claim, since the code keeps NexTrip's
  order); 13 tests (with tests/server.test.ts), lint, typechecks and `pnpm local:smoke` pass; the after-tests
  verifier measured 100% coverage of the new file.
  Next: Part 3 build, `air_quality` (waits on the owner's AirNow form; check docs/progress.md), else
  `impaired_waters` (`mpca-impaired-waters` live).
- 2026-12-07, Part 3 build: `mndex_impaired_waters` (`src/tools/impaired-waters.ts`): live over MPCA's 2024
  impaired waters FeatureServer (layer 13 lakes, layer 7 streams), by name, county, assessment unit id or impairment
  words (at least one; text must hold a letter or digit, quotes doubled), both layers merged in name order, the
  whole match list kept a day in live_cache and paged by offset. Each water carries its impairments, each
  pollutant's first-listed year and affected use, new-in-2024 and TMDL lists, watershed, source and as-of date (EPA
  approval, 2024-04-25); every answer carries MPCA's disclaimer, which its metadata requires to go with the data.
  A layer that hits its transfer limit is an error asking to narrow the search. Tests in
  tests/impaired-waters.test.ts.
  DECISION: lakes and streams only; beaches, wetlands and waters partly within reservations have no sample of their
  layer's fields yet. docs/tool-ideas.md updated.
  The first pre-test verifier failed on Biome formatting and blank text inputs matching everything (both fixed, with a
  test); the second passed (its note taken: the county normalised once for the where clause and the cache key); the
  after-tests verifier passed. 18 tests (with tests/server.test.ts), lint, typechecks and `pnpm local:smoke` pass.
  The air quality form is still not recorded as done, so `air_quality` still waits.
  Next: Part 3 build: any Part 3 tool in docs/tool-ideas.md still unbuilt, then PART 3 COMPLETE checks.
- 2026-12-07, Part 3 build check: every Part 3 table has its migration; the verified stored sources
  (`leg-schedule`, `civicplus-agendas`, `state-register`) have ingestion; the live sources serve their tools; every
  Part 3 tool in docs/tool-ideas.md is registered but `air_quality`.
  BLOCKED: air_quality: `mpca-air` waits on the owner returning the signed AirNow Data Exchange Guidelines form and
  telling the MPCA Data Desk (the NEEDS-HUMAN line of the `mpca-air` discovery entry above).
  Next: the final pass: `pnpm test:coverage`, `pnpm local:smoke`, README.md, CLAUDE.md and docs/ against the code,
  then ALL PARTS COMPLETE.
PART 3 COMPLETE
- 2026-12-07, final pass: `pnpm test:coverage` passed all 1,095 tests but was under its 100% gate in 18 files.
  Tests now cover the branches real data reaches (blank cells, missing names, ties in sort order, a budget or
  deadline spent mid-run, a body-less signup POST), and three branches that could not run were removed:
  `alert-webhook.ts` logs through `errorMessage`, `public.ts` `paymentLink` takes only pro or business (free
  returns earlier), and `mmb-transparency.ts` `writeRows` lost an `extra` default both callers override.
  Both verifiers passed. `pnpm test:coverage`: 1,111 tests, 100% statements, branches, functions and lines; lint,
  typechecks and `pnpm local:smoke` pass.
  Next: check README.md, CLAUDE.md and every docs/ page against the code, then ALL PARTS COMPLETE.
- 2026-12-07, final pass, docs: README.md, CLAUDE.md and docs/ checked against the code. CLAUDE.md lists all 30
  registered tools and every source, tool, billing and page file; every function it, README.md and docs/billing.md
  name exists. README.md's Status still said the Part 2 build had started and counted eighteen read tools; it now
  says all three parts and the paid launch are built, counts twenty-five read tools and points to
  docs/access-options.md for the sources that wait on the owner. docs/tool-ideas.md matches the registered tools
  (`air_quality` and `court_cases_for` blocked, as logged above).
ALL PARTS COMPLETE
- 2026-12-07, cleanup: deleted the uncommitted discovery leftovers the NEEDS-HUMAN lines above asked for: captures
  aelslagid-licenses, bosw-licenses, maple-grove-permits, mdh-facilities and nursing-licenses, and the samples
  mmb-transparency/{contracts-go-head.xml,contracts-since-293600.csv,index.html} and
  sos-business-data/{minnesota-business-snapshot-data,new-business-filings-2026}.html.
- 2026-12-10, Part 3 build: `legistar-meetings` (Saint Paul and Dakota County) from the Legistar Web API, which now
  answers 200 for `stpaul` and `dakota` events (`hennepin` and `ramseycounty` still 403). Source doc, registry,
  samples, synthetic fixture, loader and tests; meetings show in `mndex_upcoming_meetings`.
- 2026-12-10, Part 1 build: `saint-paul-bids` loads every Supplier Portal event into opportunities (open events'
  descriptions from their summaries). The portal stopped passing the SSO servlet on its own about 2026-12-06 (every
  list answered an empty 200); calling the SSO servlet URL first opens the session again. The all-events list is
  sorted by company, not date, so every run reads all about 36 pages. Awards and tabulations: T-068.
