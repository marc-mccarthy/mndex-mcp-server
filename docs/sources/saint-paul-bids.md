# Saint Paul Bids

Created: 2026-12-06 · Last updated: 2026-12-10

The City of Saint Paul runs every bid, RFP, RFQ and RFI in its Supplier Portal at
[stpaulbids.com](https://www.stpaulbids.com/), an Infor CloudSuite Financials (FSM) Supply Management Supplier app
at `sms-stpaul-prd.inforcloudsuite.com`. Anyone can browse open events, search all events, see plan holders and
download bid tabulations without an account; responding needs one. Saint Paul Regional Water Services (SPRWS) and the
Saint Paul Public Library post their events in the same portal. Registry entry: `saint-paul-bids`.

## Terms

- `www.stpaul.gov/robots.txt`: Drupal default (`User-agent: *`, disallows only `/admin/`, `/search/`, `/user/...`
  and similar). It does not cover the portal host.
- `sms-stpaul-prd.inforcloudsuite.com/robots.txt` returns 404: no robots rules for the portal.
- [Website policies](https://www.stpaul.gov/website-policies) hold only accessibility and privacy policies:
  "Every access to this site results in logged information." and "All information collected is subject to the
  Minnesota Government Data Practices Act." No copyright, reuse, bot or scraping clause anywhere on the city site
  or the portal (the portal landing page has no terms link; each event has its own contract terms for bidders).
- Cost: no fee, plan or key for viewing events or tabulations. An event page says only "You must sign in to
  respond to this event. Please register if you do not already have an account."

Result: `automation_allowed: unclear` (no terms at all, so no explicit grant), `cost_model: free`,
`status: verified`, priority 1 (the state's second-largest city, with bidder tabulations and plan holders).

## Endpoints

All paths are under `https://sms-stpaul-prd.inforcloudsuite.com/fsm/SupplyManagementSupplier/` and need
`csk.SupplierGroup=CoSP`. Every call returns JSON (`{"dataViewSet": {...}}` for lists, a form object for a record).

| Endpoint | Use |
| --- | --- |
| `GET https://www.stpaulbids.com/` | 302 to the Infor SSO servlet (`/sso/SSOServlet?_action=LOGINASSERT...`), which sets an anonymous session and lands on `land/99-2`; since about 2026-12-06 it lands on `land/99-2` directly with no session (see Quirks) |
| `GET https://sms-stpaul-prd.inforcloudsuite.com/sso/SSOServlet?_action=LOGINASSERT&_serviceName=FSM.IEFINAPP.SUPPLYMANAGEMENTSUPPLIER&_ssoTenant=STPAUL_PRD&_ssoOrigUrl=<land/99-2 URL>` | Opens the anonymous session (sets `INFORTAM` and load balancer cookies) |
| `GET land/99-2` | Landing page (HTML app shell) |
| `GET menu/XiSupplierHome?output=spec&allLevels=true` | Menu: Browse Open Events, Search All Events, Events With Plan Holders, Bid Tabulations |
| `GET list/SourcingEvent.XiOpenForBid?pageop=load&pagesize=10&menu=SPEvents.BrowseOpenEvents` | Open events |
| `GET list/SourcingEvent.XiAllEvents?pageop=load&pagesize=50&menu=SPEvents.SearchAllEvents` | All events, sorted by company (8, 3, then 1) and event number, not by date (`pagesize` 50 works; then `pagingUrls.nextPageUrl`) |
| `GET list/SourcingEvent.XiEventPlanHolders?...&menu=SPEvents.EventsWithPlanHolders` | Events with plan holders |
| `GET list/SourcingEvent.EventsForBidTabulation?sortOrderName=SourcingEvent.ByFinalizedDate&pageop=load&pagesize=20&menu=SPEvents.BidTabulations` | Events with a bid tabulation, by finalized date |
| `GET form/SourcingEvent[ByCompany](<company>,<event>).XiSupplierPortalSummary?pageop=load&pagesize=1` | Event summary: description, dates, rules (no `pk` needed) |
| `POST form/SourcingEvent[ByCompany](<company>,<event>\|NotificationStatus=2)` | Form refresh the page sends after load |
| `GET list/SourcingEventAttachment.ListAttachmentCardList?pageop=load&pagesize=99&dependentList=true&relation=SourcingEvent[ByCompany](<c>,<e>\|NotificationStatus=2).SupplierSourcingEventAttachmentsRel` | Attachment titles and MIME types |
| `GET list/SourcingEventPlanHolder.PlanHoldersCardList?...relation=...SourcingEventPlanHolder_PartSetRel` | Plan holders (10 a page) with awarded status |
| `GET list/SourcingEventPlanHolder.PrimeContractorListSupplier?...` | Prime contractors list (empty on the sampled event) |
| `GET list/SourcingEventContact.ListContactCardList?...` | City buyer for the event |
| `GET list/SourcingEventQandA.SupplierQAndACardList?...` | Answered questions |
| `GET list/SourcingEventQuestion.SupplierQuestionsCardList?...` | Questions bidders must answer |
| `GET navigation/SourcingEvent[ByCompany](<c>,<e>).BidTabulation?fromlist=SourcingEvent[ByCompany](<c>,<e>)` | Bid tabulation PDF, generated on request |

Brackets, parentheses, commas and `|` are percent-encoded in real requests. `<company>` is 1 for the City, 3 for the
Library and 8 for SPRWS.

Paging: each list response has `pagingInfo` (`hasNext`, `fk` first key, `lk` last key) and `pagingUrls`
(`nextPageUrl`, `lastPageUrl`); follow `nextPageUrl` (`pageop=next` with `fk`/`lk`). `pagesize` sets the page size.

## Fields

List row (`data[].fields`, each `{value}`): `SourcingEvent` (event number), `Company` (1 City, 3 Library, 8 SPRWS),
`_op_EventVersionString_spc_translation_cp_` (`<event>-<version>`; the version counts amendments), `Name` and
`EventReference` (60 characters, prefix `RFB-`, `RFP-`, `RFQ-`, `RFI-` then the department: `PW`, `PARKS`, `SPRWS`,
`SPPD`, `OFS`, `CAO`, `FED`), `SourcingEventType` (`REQUEST FOR BID`, `REQUEST FOR PROPOSALS`, `REQUEST FOR
INFORMATION`, ...), `Category`, `SubCategory` (empty in every sample), `OpenDate`, `CloseDate`, `DerivedCloseDate`
(`YYYYMMDDhhmmss00` in UTC: `2026121620000000` is 2:00 PM Central), `CurrencyCode`, `RequireBidBond`. The
tabulation list adds `FinalizedDate` (`YYYYMMDD`, `00000000` when none).

Event summary adds `Description` (free text with bid details, pre-bid meetings and addenda dates),
`QandAOpenDate`, `DerivedTextQAClose`, `Sealed`, `RequireAllLines`, `BidBondPercent`, `EventLinesCount`,
`AwardedLink`, and `_op_TermsAndConditionsText_spc_translation_cp_` (HTML of the contract terms).

Plan holder row: `_op_DerivedSupplierName_spc_translation_cp_` (company, 30 characters shown), `NotifiedSupplier`
(`COSP <supplier number>`, stable per company), `_op_AwardedStatus_spc_translation_cp_` (`Yes`/`No`),
`_op_ResponseTag_spc_translation_cp_`, `SourcingEvent_col_Status` (1 Draft, 2 Open, 3 Cancelled, 4 Closed,
5 Suspended). It also returns the contact's name, email and phones; MNdex stores company, supplier number and
awarded status only (the plan-holder `DECISION:` in `docs/progress.md`).

Bid tabulation PDF: event, version, name, reference, description, open and close dates (Central time), then each
supplier with name, street address and "as read" bid amount, then per item each supplier's quantity, unit price
and extended amount. Header: "\" As Read \" Bid Totals May Contain Errors; Values Are Subject To Verification."

## Size and freshness

5 open events on 2026-12-06; event numbers reach 1788, so about 1,800 events since the portal began (the
tabulation list's last page holds events with no finalized date). About 20 tabulations were finalized from
2026-10-02 to 2026-12-01, roughly 7 a month. New events weekly. Incremental: open list daily (new or changed
version strings); all-events list, every page each run (it is sorted by company, not date; see Ingestion); tabulation list daily, fetch the
PDF for each new finalized event; plan holders for open events daily (awarded status changes after close).

## Ingestion

`src/ingest/saint-paul-bids.ts`, daily: open the session through the SSO servlet, then read the all-events list,
50 events a page (about 36 pages back to the portal's start), every page each run: the list is sorted by company
(8 SPRWS, 3 Library, then 1 City) and event number, not by date, so the first 50 rows held only SPRWS events back to
2024-08 on 2026-12-10 and a date cut-off would never reach the City's. Each event is upserted into `opportunities` by
`<company>-<event>`: `Name` as title, the event number as
`agency_number`, the name's department (`PW`, `PARKS`, `SPRWS`, `SPPL`), `SourcingEventType` as type (bid, rfp, rfq
for quotes or qualifications, rfi),
the supplier status (`Open` open, `Awarded` awarded, `Cancelled` or `EventCanceled` cancelled, `Pending Award`
closed), `_op_OpenDate_spc_date_cp_` as `posted_at` and `CloseDate` (UTC) as `due_at`, with Saint Paul and Ramsey
County (27123). Company 1 is `city-saint-paul`, 3 `saint-paul-public-library` and 8
`saint-paul-regional-water-services`. Three cancelled events (two training events and 1-794, an RFP) carry the open date `00000000`, stored
as no date. A name prefix of three or four letters (`RFB-`, `RFQU-`) comes before the department. A local run on 2026-12-10 stored 1,596 events (1,351 City, 220 SPRWS, 25 Library; 4 open, 1,010 awarded,
335 closed, 247 cancelled). An open event's summary
gives the description; once it closes the stored description is kept. Portal pages open only inside a session, so
the link shown is `stpaulbids.com`. Plan holders (awards) and bid tabulations are not read yet (T-068). An empty page
(no session) fails the run. The cursor is the next page URL when the budget runs out, and each stored page
checkpoints it, so a failed run resumes there. If that saved page itself fails or holds no event list, the run logs it and starts over
from the first page (once per run); a failure on any other page fails the run.

## Join keys

Event number plus company joins the list, summary, plan holders and tabulation. Supplier names and addresses in
tabulations, and plan-holder company names, join to `dli-licenses` and businesses by normalized name.
`NotifiedSupplier` is a stable supplier id within the portal. Agency is the City of Saint Paul, the Library or
SPRWS; the name prefix gives the department.

## Quirks

- Plain HTTP works: follow the `www.stpaulbids.com` redirect chain with a cookie jar (the SSO servlet sets an
  anonymous session), then call the list URLs. Without the session cookies every call is a 302 to SSO. Since about
  2026-12-06 `www.stpaulbids.com` lands on `land/99-2` without passing the SSO servlet, and every list then answers
  an empty 200; calling the SSO servlet URL (Endpoints) first opens the session again (checked 2026-12-10).
  `samples/saint-paul-bids/plain-http-open-events.json` is the open list fetched that way with curl.
- Times are UTC in the JSON; the PDF prints Central time.
- Tabulations are "as read" totals and include odd bids (a $1.00 bid on event 1750); they show bids, not the award.
  Plan-holder `AwardedStatus` is the only award signal.
- `samples/saint-paul-bids/portal.html` is the 404 that `www.stpaulbids.com/portal` (the link the city's bidding
  page gives) returns; the bare domain works.
- `samples/saint-paul-bids/event-1778-planholders.json` is trimmed: contact names, emails and phones removed.
- The bid tabulation PDF was read, not committed; `bid-tabulation-1750.json` holds its values.
