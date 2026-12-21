# Coverage

Created: 2026-12-06 · Last updated: 2026-12-10

Which record types MNdex has for each county and major city, by part. Source ids point to
`sources/registry.yaml`. Discovery updates this after each source.

## Part 1: contractors and trades

### Counties

Metro parcels come from `metrogis-parcels` (quarterly, fresher); the other opt-in counties from `open-parcels`
(quarterly):

| County             | Parcels            | Bids | Permits | Inspections |
| ------------------ | ------------------ | ---- | ------- | ----------- |
| Anoka (metro)      | `metrogis-parcels` | `anoka-county-bids` (current and awarded, highway openings); `connex` (highway contracts and awardees); documents on `questcdn` and `public-purchase` (needs-human) | none: the county issues no permits; cities do | none: `anoka-county-inspections` skipped (food and lodging inspections only by data request) |
| Carver (metro)     | `metrogis-parcels` | `connex` (highway contracts and awardees); `carver-county-bids` (road, bridge and parks construction since 2022; needs-human: Akamai bot block) | `carver-county-permits` (needs-human: township building permits, no public list found, site behind Akamai); cities issue their own |             |
| Dakota (metro)     | `metrogis-parcels` | `dakota-county-bids` (services, parks, IT); `connex` (highway contracts and awardees); `questcdn` (construction and transportation, needs-human) | none: `dakota-county-permits` skipped (septic records only on request); cities and townships issue building permits | none published |
| Hennepin (metro)   | `metrogis-parcels` | `hennepin-supplier-portal` (goods/services); `connex` (highway contracts and awardees); `hennepin-procureware` (construction, needs-human) | `hennepin-septic` (2,412 septic permits on 5,972 sites with Hennepin PID, in the cities that leave septic to the county; no dates or installer). Building permits come from the cities | none published (the county inspects food, pools and lodging in some suburbs) |
| Ramsey (metro)     | `metrogis-parcels` | `ramsey-county-opportunities` (a few services and grants); `connex` (highway contracts and awardees); `demandstar` (most bids, needs-human) | none: no county permit data found; the cities issue building permits | none: `ramsey-county-inspections` skipped (suburban food, pool and lodging inspections only by data request) |
| Scott (metro)      | `metrogis-parcels` | `connex` (highway contracts and awardees); `scott-county-bids` (needs-human: site blocked by Cloudflare) | `scott-county-permits` (needs-human: township building permits in an ePermit portal behind an account; site behind Cloudflare); cities issue their own |             |
| Washington (metro) | `metrogis-parcels` | `washington-county-bids` (Public Works and services, since 2012) | `washington-county-septic` (needs-human: septic records only in a portal behind an account); cities issue building permits | none published (the county inspects food service) |

The other 53 counties in `open-parcels`: Aitkin, Becker, Benton, Big Stone, Carlton, Cass, Chippewa, Chisago,
Clay, Clearwater, Cook, Crow Wing, Dodge, Douglas, Fillmore, Grant, Houston, Isanti, Itasca, Jackson,
Koochiching, Lac qui Parle, Lake, Lake of the Woods, Lyon, Marshall, McLeod, Mille Lacs, Morrison, Mower,
Murray, Norman, Olmsted, Otter Tail, Pennington, Pipestone, Polk, Pope, Red Lake, Renville, Rice, Sherburne,
St. Louis, Stearns, Steele, Stevens, Traverse, Wabasha, Waseca, Wilkin, Winona, Wright, Yellow Medicine.

No parcels yet (not opted in): Blue Earth, Brown, Cottonwood, Faribault, Freeborn, Goodhue, Hubbard, Kanabec,
Kandiyohi, Kittson, Le Sueur, Lincoln, Mahnomen, Martin, Meeker, Nicollet, Nobles, Pine, Redwood, Rock,
Roseau, Sibley, Swift, Todd, Wadena, Watonwan, Beltrami.

### Cities

| City        | Bids | Permits | Inspections |
| ----------- | ---- | ------- | ----------- |
| Minneapolis | `minneapolis-bids` (eSupplier open events, upcoming list, bid tabulations with every bidder); `connex` (road and utility contracts and awardees) | `minneapolis-permits` (402,744 building, plumbing, mechanical and wrecking permits since 2016-12, daily, with Hennepin PID, contractor, value and status) | `minneapolis-food-inspections` (about 7,500 food business inspections since 2023 with score and each violation, weekly, with Hennepin PID and food license number) |
| St. Paul    | `saint-paul-bids` (stored: every Supplier Portal event, open and past, for the City, the Library and SPRWS; plan holders with awarded status and bid tabulations with every bidder are not loaded yet, T-068); `connex` (road and utility contracts and awardees) | `saint-paul-permits` (PAULIE: every permit since 1999, daily, with Ramsey PIN, value, contractor and owner); `saint-paul-permits-open-data` (317,968 permits 2015-07 to 2025-06 with contractor names, frozen) |             |
| Rochester   | `rochester-bids` (active RFPs and RFQs from the city page, no awards); `connex` (Public Works contracts and awardees) | `rochester-permits` (monthly spreadsheets of issued permits since 2018, about 1,400 a month, with Olmsted parcel, value, contractor and owner; live status in Accela) |             |
| Duluth      | `duluth-bids` (needs-human: current and archived bids since 2019 with bid summaries naming every bidder; commercial use needs the city's written permission); `connex` (road and utility contracts and awardees) | `duluth-permits` (needs-human: ePlace search of 242,998 permits with St. Louis County parcel; commercial use needs the city's written permission) |             |
| Bloomington | `bloomington-bids` (open bids with project number and deadline, recently closed titles; documents on bids&tenders, never fetched); `connex` (road and utility contracts and awardees) | `bloomington-permits` (monthly spreadsheets of issued building permits since 2021, about 150 a month, with address, scope and value; no contractor, owner or parcel; CityView portal behind a CAPTCHA) |             |
| Brooklyn Park | `brooklyn-park-bids` (service and goods RFPs with closing date and PDFs); `connex` (road and utility contracts and awardees); construction plans on `questcdn` (needs-human) | `brooklyn-park-permits` (monthly PDF reports since 2025-01, about 180 permits a month, with contractor, address, value and status) |             |
| Plymouth    | `plymouth-bids` (needs-human: open Engineering projects with PDFs, behind an Akamai bot block); bidding documents and results on `questcdn` (needs-human) | `bsa-online` (needs-human: permits only in BS&A Online, whose terms ban bots and commercial use without consent; no city report or open data) |             |
| Maple Grove | `maple-grove-bids` (construction bids with awardees and every bidder's amount; plans on `questcdn`, needs-human) | `logis-epermits` (every trade, daily, with contractor and issued, applied and final dates; 1,051 issued in 2026-11; no value or parcel) |             |
| Lakeville   | `connex` (road and utility contracts and awardees); `lakeville-bids` (rarely used: 2 Public Works bids in 2026) | `bsa-online` (needs-human: permits only in BS&A Online, whose terms ban bots and commercial use without consent); `lakeville-permits` skipped (monthly totals only, about 700 permits a month) |             |
| Blaine      | `blaine-bids` (6 postings since 2024, mostly service RFPs; construction plans on QuestCDN, needs-human) | `blaine-permits` (iMS guest search with CSV export, daily, since at least 2020; 433 issued in 2026-11, with applicant/contractor; no value or parcel) |             |
| St. Cloud   | `st-cloud-bids` (311 bids since 2012, recent ones with their QuestCDN project number; no awardees; plans on `questcdn`, needs-human) | `st-cloud-permits` (monthly PDF reports of every permit issued, about 500 a month, with contractor, dates and building valuation; stored from January 2026; live status in Accela) |             |
| Eagan       | `eagan-bids` (recent Public Works awards with awardee and amount, RFPs when posted; open bids on `questcdn`, needs-human); `connex` (road and utility contracts and awardees) | `eagan-permits` (needs-human: LAMA permit search and Open Data reports behind a Cloudflare challenge) |             |
| Burnsville  | `burnsville-bids` (open RFPs as PDF links; construction bids on `questcdn`, needs-human); `connex` (road and utility contracts and awardees) | `burnsville-permits` (monthly PDF reports since 2024-01 of commercial building permits only, about 15 a month, with contractor and valuation; OpenGov search behind Cloudflare Turnstile) |             |
| Apple Valley | `apple-valley-bids` (14 bids since 2022, construction ones with city and QuestCDN project numbers; no awardees) | `logis-epermits` (every trade, daily, with contractor and dates; 505 issued in 2026-11) |             |
| Coon Rapids | `coon-rapids-bids` (occasional RFPs, none open on 2026-12-06; construction bids on `questcdn`, needs-human) | `bsa-online` (needs-human: permits only in BS&A Online, whose terms ban bots and commercial use without consent; no city permit reports) |             |
| Eden Prairie | none: `eden-prairie-bids` skipped, the city page only links its QuestCDN plan room | `logis-epermits` (every trade, daily, with contractor and dates; 499 issued in 2026-11) |             |
| Minnetonka  | `minnetonka-bids` (open construction bids with quantities and city and QuestCDN project numbers; none open on 2026-12-06) | `logis-epermits` (every trade, daily, with contractor and dates; 694 issued in 2026-11) |             |
| St. Louis Park | `st-louis-park-bids` (bid ads and RFPs among the city's legal notices, title and date with a PDF; about 15 a year) | `logis-epermits` (every trade, daily, with contractor and dates; 745 issued in 2026-11) |             |
| Edina       | none: `edina-bids` skipped, the city bids page sends visitors to its QuestCDN plan room; RFPs are loose PDFs | `logis-epermits` (every trade, daily, with contractor and dates; 601 issued in 2026-11) |             |
| Mankato     | none: `mankato-bids` skipped, the city bids page only links its QuestCDN plan room; RFPs appear in council packets | `mankato-permits` (needs-human: monthly PDF reports of every permit, about 270 a month, with contractor, cost and issue date; Akamai blocks non-browser clients) |             |
| Moorhead    | `moorhead-bids` (occasional service and materials RFPs, none open on 2026-12-06; construction bids on `questcdn`, needs-human) | `moorhead-permits` (monthly year-to-date New Homes report, about 60 to 100 permits a year, with builder, address, Clay County parcel and valuation; other permits only as monthly totals) |             |
| Woodbury    | none: `woodbury-bids` skipped, the city site has no bid listing (construction bids on QuestCDN) | `woodbury-permits` (needs-human: city site blocked by Cloudflare; permit portal not identified) |             |
| Shakopee    | `shakopee-bids` (a few RFPs and bids a year with QuestCDN project numbers; no awardees) | `shakopee-permits` (EnerGov search of 135,866 permits, every trade, daily, with Scott PIN, value, contractor and owner) |             |
| Maplewood   | none (`maplewood-bids` skipped: the CivicPlus bid page is empty, closed bids included; bids go through QuestCDN) | `maplewood-permits` (Accela search and detail pages, about 3,500 building, plumbing and mechanical records a year since 1999, daily, with Ramsey PIN, value, licensed professional with DLI-shaped license number, and owner) |             |
| Richfield   | none (`richfield-bids` skipped: the city's bid link redirects to QuestCDN and its CivicPlus bid list is empty) | `richfield-permits` (needs-human: Citizenserve portal behind a reCAPTCHA check) |             |
| Cottage Grove | none (`cottage-grove-bids` skipped: 2 RFPs that closed in 2023, nothing open; construction bids on QuestCDN) | `cottage-grove-permits` (history only: EnerGov search of 71,976 permits issued 1994 through 2023, with Washington PIN, value and contractor; newer permits are not public, the city takes history requests by email) |             |
| Roseville   | `connex` (Engineering bids, plan holders, results and abstracts; 64 awards); `roseville-bids` skipped (a few free-text RFQ pages) | `roseville-permits` (Accela search and detail pages, about 6,300 building, electrical, mechanical and plumbing records a year, daily, with Ramsey PIN, valuation, applicant, owner and the contractor's DLI license number) |             |

The other largest cities are not evaluated yet. Savage, Ramsey, Crystal, Golden Valley, South St. Paul, White
Bear Lake, Waconia and Le Sueur permits are in `logis-epermits` (counts per city in docs/sources/logis-epermits.md).
Farmington is a LOGIS member but has no public permit search.

### Statewide

- Contractor and trade licenses (all counties): `dli-licenses`, daily.
- County and city road, bridge and utility contracts with awardees: `connex`, daily, for 80 counties (all but
  Fillmore, Kandiyohi, Le Sueur, Traverse, Wabasha, Washington and Yellow Medicine) and 28 cities, including
  Minneapolis, St. Paul, Rochester, Duluth and Bloomington.
- State bids: `osp-solicitations` (needs-human: ShieldSquare bot block); `state-register` (weekly, State
  Contracts P/T solicitations over $50,000 and Non-State bids from local bodies such as watershed districts
  and the Metropolitan Airports Commission).
- Metropolitan Council bids, 7 metro counties: `metro-council-bids` (needs-human: Cloudflare blocks
  non-browser clients; transit, wastewater and service RFPs and IFBs, 12 open on 2026-12-06, no awards).
- Trunk highway construction contracts, all counties: `mndot-lettings` (weekly; every awarded contract
  since the 2016 letting year with every bidder's total; MnDOT refuses older abstracts, and unit prices are
  not stored).
- Newspaper legal notices, including bid ads, all counties: `public-notice-mn` (needs-human: terms are
  non-commercial only and forbid storing the notices).

### School districts

| District | Bids |
| -------- | ---- |
| Anoka-Hennepin (ISD 11) | `anoka-hennepin-schools-bids` (needs-human: Cloudflare; 6 open bids on 2026-12-06, construction and goods, no awards) |
| Minneapolis (SSD 1) | `mpls-schools-bids` (needs-human: Cloudflare; 5 open on 2026-12-06, four roofing projects and an ERP RFP, no awards) |
| Saint Paul (ISD 625) | `spps-bids` (GetAll open list: number, type, buyer, closing and pre-bid dates; 2 current on 2026-12-06, no awards) |

## Part 2: Minnesota businesses

Statewide:

| Record type | Sources |
| ----------- | ------- |
| Business filings | none: `sos-business-data` (needs-human: paid bulk file, $710 a month, and site terms forbid scraping) |
| State contract awards | `mmb-transparency` (every state agency contract from SWIFT: payee, type, dates, amount; 43,584 active in FY2027; no working ingestion filter; the unfiltered export stops at 35,620 rows) |
| State vendor payments | `mmb-transparency` (each payee's total paid in a budget year: 34,009 payees in 2027; no agency, id or date) |
| Environmental permits and sites | `mpca-wimn` (191,564 MPCA sites statewide: air, stormwater, septic, feedlot, hazardous waste, tanks, cleanups; weekly) |
| Licensed health facilities | `mngeo-health-facilities` (142 hospital and 359 nursing and boarding care home rows, annual; the full daily MDH directory returns 403 to automated clients) |
| Professional licenses | none yet: `mn-licensing-boards` (needs-human: health boards and AELSLAGID lookups sit behind a captcha challenge; licensee lists are paid); `commerce-licenses` (needs-human: Vertafore terms are non-commercial only and forbid building a database) |
| Court cases | none yet: `courtlistener` (needs-human: free public-domain quarterly bulk files with federal District of Minnesota and Minnesota appellate dockets and opinions, but all-courts bzip2 files of 2.5 to 5 GB that a Worker cannot read). State district courts are out of scope (paid subscription only) |
| Liquor licenses | none statewide yet: `age-liquor-licenses` (needs-human: every state liquor license with owners/officers and a daily change date, free JSON, but the host's Radware bot manager challenges plain HTTP clients). Minneapolis and Saint Paul only: `minneapolis-licenses`, `saint-paul-licenses` |

Cities:

| City | Business and rental licenses |
| ---- | ---------------------------- |
| Minneapolis | `minneapolis-licenses` (641 on-sale and 182 off-sale liquor licenses, monthly; 23,320 active rental licenses with owner, applicant and units, weekly; Hennepin PID). No general business-license layer; the trade license layers are stale (2023) |
| Saint Paul | `saint-paul-licenses` (PAULIE: 22,412 business licenses and trade competency cards, daily, with Ramsey PIN, company, DBA and card holder; license contacts are not public). The open data liquor layer (306 rows) stopped at 2025-07-01 |
| Shakopee | `shakopee-licenses` (EnerGov: 5,807 rental, liquor, food, hemp, towing and other licenses since 2014, daily, with Scott PIN and public owner and applicant contacts) |
| Duluth | none: `duluth-licenses` (needs-human: 7,864 ePlace licenses, mostly rental, but the city's terms bar commercial use without written permission) |
| Maplewood | `maplewood-licenses` (Accela: liquor, food, tobacco, cannabis and hemp, lodging, massage, motor vehicle, pawn and secondhand, waste haulers, rental, building and public works contractors; no PIN, address only) |
| Roseville | `roseville-licenses` (Accela: city contractor licenses and rental licenses and registrations; no liquor or other business license types) |
| Cottage Grove | `cottage-grove-licenses` (EnerGov: 9,007 rental, liquor, CBD, massage, solicitor and peddler licenses, with Washington PIN on rentals and public applicant contacts) |
| Rochester | `rochester-licenses` (Accela: rental housing licenses only, with owner, manager company, units and parcel on the detail page; no liquor or other business licenses public) |
| Bloomington | none: `bloomington-licenses` (skipped: the city publishes application forms only, no license list, lookup or download) |

## Part 3: all things Minnesota

Statewide:

| Record type | Sources |
| ----------- | ------- |
| Lakes and fishing | none yet: `dnr-lakefinder` (needs-human: every lake's size, depth, fish and invasive species, surveys, ice and water levels as free JSON, but DNR requires a signed Data License Agreement for commercial use) |
| Parks, trails and water accesses | none yet: `dnr-commons` (needs-human: 3,025 public water accesses, 83 state park units, state trails and forest campgrounds as free FeatureServers, under the same DNR agreement) |
| Road conditions and closures | `mndot-511` (live: every active 511 event statewide, 681 on 2026-12-07: winter driving conditions, closures, crashes, maintenance, weight and length limits) |
| Road construction | `mndot-wzdx` (live, CC0: 123 MnDOT work zones with roads, direction, mileposts, dates and impact, updated every minute); construction events also in `mndot-511` |
| Transit (Twin Cities metro) | `metro-transit` (live NexTrip: real-time departures, routes, stops and vehicles for Metro Transit and eight other metro providers; GTFS schedule) |
| Schools and districts | `mde-schools` (live, any purpose: 5,904 public and nonpublic school program locations with grades, address and NCES id, 1,184 public school buildings, 329 district boundaries and 776 attendance areas, SY2025-26) |
| School enrollment | `nces-ccd` (live, public domain: 2,781 public schools and 329 districts, 2024-2025, with enrollment by grade and race, teachers and lunch eligibility) |
| School report cards (tests, graduation) | none yet: `mde-report-card` (needs-human: the Report Card and MDE data pages answer scripts with a captcha) |
| Air quality | `mpca-air` (live: current AQI, yesterday's AQI and MPCA's forecasts for 17 Minnesota reporting areas, PM2.5 and ozone, through EPA AirNow's public file) |
| Water quality | `mpca-impaired-waters` (live, no use constraints: EPA-approved 2024 impaired waters list, 1,745 lakes and 2,103 stream reaches with pollutants and listing years, plus beaches and wetlands) |
| Election results and polling places | none yet: `sos-election-results` (needs-human: free semicolon files of every race, statewide to precinct, but the SOS site terms forbid automated collection without an exemption) |
| Public meetings (Legislature) | `leg-schedule` (stored: every House, Senate and joint committee meeting and floor session with room, chair, agenda and bills, about 2,000 a year) |
| Public meetings (state boards and agencies) | `state-register` Official Notices (stored: weekly meeting notices and public hearings of state boards and agencies, a few per issue) |
| Public meetings (local) | `civicplus-agendas` (stored: agendas and minutes links by public body and meeting date for Washington County, Anoka County, Maple Grove and St. Cloud's senior center board) and `legistar-meetings` (stored: Saint Paul and Dakota County bodies from the Legistar API, with time, location, agenda, minutes and video links); Hennepin and Ramsey counties (Legistar) and Minneapolis (LIMS) are blocked by bot checks or a key, and Carver and Scott counties, Minnetonka, Plymouth and Eden Prairie answer a Cloudflare challenge; the other large cities post meetings outside a CivicPlus Agenda Center and are not covered |
