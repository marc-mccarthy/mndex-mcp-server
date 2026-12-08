# CivicPlus Agenda Center (county and city meeting agendas and minutes)

Created: 2026-12-07 · Last updated: 2026-12-07

Many Minnesota counties and cities run their website on CivicPlus CivicEngage, whose Agenda Center module
(`/AgendaCenter`) lists every public body's meetings with the meeting date and links to the agenda and minutes
PDFs. One reader covers every site. Registry entry: `civicplus-agendas`.

## Sites

Probed 2026-12-07 on the metro counties and the largest cities that run CivicPlus:

| Site | Bodies | Rows on the landing page (current year) |
| ---- | ------ | --------------------------------------- |
| Washington County (`https://www.washingtoncountymn.gov`) | 6: Board of Commissioners, Regional Rail Authority, Gold Line Joint Powers Board, Board of Adjustment and Appeals, Planning Advisory Commission, advisory boards | 98 |
| Anoka County (`https://www.anokacountymn.gov`) | 12: Board of Commissioners, HRA, Regional Railroad Authority, Library Board, the board committees | 119 |
| Maple Grove (`https://www.maplegrovemn.gov`) | 11: City Council, Planning Commission, EDA, Parks and Recreation Board, others | 107 |
| St. Cloud (`https://www.ci.stcloud.mn.us`) | 1: Whitney Senior Center Advisory Board | 4 |

Apple Valley, Blaine, Burnsville and Lakeville have the module but no rows: they post meetings elsewhere.
Bloomington, Brooklyn Park, Coon Rapids, Eagan, Rochester, St. Louis Park, Moorhead and Duluth answer 404 at
`/AgendaCenter`; Minnetonka, Plymouth, Eden Prairie and Carver County answer 403 with a Cloudflare challenge.
Hennepin and Ramsey counties and Saint Paul use Legistar (blocked, docs/progress.md), Minneapolis uses LIMS
(blocked), and Dakota County's site is Adobe Experience Manager, not CivicPlus.

## Terms

- Every site serves the CivicPlus default robots.txt: group `User-agent: *` disallows admin, search, map, RSS and
  calendar paths with `Crawl-delay: 10`; a second group naming AI and SEO crawlers (`GPTBot`, `ClaudeBot`, `CCBot`
  and others) adds `/RSSFeed.aspx`, `/bids.aspx`, `/Calendar.aspx` and others. No group disallows `/AgendaCenter`.
- Washington County's [copyright page](https://washingtoncountymn.gov/site/copyright): "All content © 2006-2026
  Washington County, MN and its representatives. All rights reserved." The Agenda Center pages carry no terms,
  and no site has a clause on bots or reuse.
- Plain HTTP gets 200; no bot check.

Result: `automation_allowed: unclear` ("All rights reserved" with no reuse grant), `cost_model: free`,
`status: verified`. Meeting agendas and minutes are public data under Minn. Stat. § 13D.01 (Open Meeting Law),
subd. 6, which requires the materials given to members to be available to the public.

## Endpoints

| Endpoint | Use |
| -------- | --- |
| `GET /AgendaCenter` | Every category (public body) with the current year's meetings, HTML |
| `POST /AgendaCenter/UpdateCategoryList` with form `year=<yyyy>&catID=<id>` | One category's meetings for one year, an HTML fragment (same rows) |
| `GET /AgendaCenter/ViewFile/Agenda/_<MMDDYYYY>-<id>` | The agenda PDF (`content-disposition` names the file; a full packet can be 12 MB) |
| `GET /AgendaCenter/ViewFile/Minutes/_<MMDDYYYY>-<id>` | The minutes PDF, once posted |
| `GET /AgendaCenter/PreviousVersions/<id>` | Earlier versions of an amended agenda |
| `GET /RSSFeed.aspx?ModID=65&CID=All-0` | RSS of the latest postings (title, link, pubDate only; no body or meeting date); disallowed for named AI crawlers |
| `GET /AgendaCenter/Search/?term=&CIDs=all&startDate=<MM/DD/YYYY>&endDate=<MM/DD/YYYY>&dateRange=&dateSelector=` | Keyword and date search; answered 404 with these parameters on Washington County |

No pagination: the landing page holds the current year for every category, and `UpdateCategoryList` the rest,
one year at a time. Each category's `ul.years` lists the years it has (Washington County: back to about 2012).

## Fields

Each `tr.catAgendaRow` inside `#table<catID>` (category name in the `h2` with `aria-controls`):

| Field | Type | From |
| ----- | ---- | ---- |
| `file_id` | text | `h3` id, `_<MMDDYYYY>-<id>`; the number after the dash is unique per site |
| `meeting_date` | date | `strong` text (`Dec 1, 2026`) and its `aria-label` ("Agenda for December 1, 2026"); also in `file_id` |
| `title` | text | the `a` text in the first cell (Agenda, Full Meeting Packet, Special Meeting, Work Session, ...) |
| `agenda_url` | url | `ViewFile/Agenda/...` link |
| `minutes_url` | url or empty | `td.minutes` link; empty until minutes are approved |
| `category` | text | the public body |

## ID scheme and quirks

- Record id: site host plus the numeric id from `file_id`. One meeting can have two rows (agenda and full packet).
- Minutes arrive weeks later on the same row, so a stored row changes when its `minutes_url` appears.
- Agenda text is only in the PDF; `src/ingest/pdf.ts` could read it, but packets are large. Store the row and
  link, and read the PDF only if a tool needs agenda items.
- Honor `Crawl-delay: 10`: a daily run is one landing page per site plus one `UpdateCategoryList` per category
  for a backfill.
- Each category shows its own latest year: St. Cloud's only body showed 2025 on 2026-12-07. Sites with group
  headings put each category name in an `h3` under the group's `h2`; sites without them use the `h2`.
- The heading can carry `— Amended <date time>` or `— Posted <date time>` after the meeting date.

## Ingestion

`src/ingest/civicplus-agendas.ts` reads each site's `/AgendaCenter` once a day (one request per site, so the crawl
delay never applies) and upserts every row into meetings, keyed `<host>/<id>`. The heading note is hashed, so an
amended agenda counts as changed, as does newly posted minutes. A row gone from its category's shown year gets
`removed_at`; other years are left alone. The cursor is the host of the next site when a tick's budget runs out.
Earlier years (`UpdateCategoryList`) are not backfilled: the tools read upcoming and recent meetings.
