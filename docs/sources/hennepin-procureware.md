# Hennepin County ProcureWare Bids

Created: 2026-12-06 · Last updated: 2026-12-06

Hennepin County Purchasing and Contract Services posts its construction and transportation bids, with due
dates and awardees, on ProcureWare (a Bentley Systems product): <https://hennepin.procureware.com/Bids>.
Goods, general, human and professional services go on the county's PeopleSoft Supplier Portal
(`https://supplier.hennepin.us/`), not covered here. County page:
<https://www.hennepincounty.gov/services/business-support/contracting-county/becoming-a-vendor-for-the-county>.
Registry entry: `hennepin-procureware`.

## Terms

- No terms of use are linked from the ProcureWare site.
- `hennepin.procureware.com/robots.txt` (read in a browser; plain HTTP gets 403): `user-agent: *` /
  `disallow: /`.
- `www.hennepincounty.gov/robots.txt`: `User-agent: *` / `Disallow:` (allows all).
- The bid grid's JSON call (`POST /domain/Generic/Grid`) returns 403 to a non-browser client even with the
  session cookies a normal visit sets; `GET /Bids` itself returns 200.

Result: `automation_allowed: unclear`, `status: needs-human`. Discovery read the list in a browser (Playwright),
but a Worker cannot call the grid without passing as a browser, which MNdex does not do. Ask Hennepin Purchasing
for a feed (`docs/access-options.md`).

## Endpoints

| Endpoint                                     | Use                                                              |
| -------------------------------------------- | ---------------------------------------------------------------- |
| `GET /Bids`                                  | Bid list page (Kendo grid shell)                                 |
| `POST /domain/Generic/Grid`                  | Grid data, JSON                                                  |
| `GET, POST /domain/Abe/RenderViewAjax`       | Renders the page's view layout (HTML fragments)                 |
| `GET /Bids/<GuidId>`                         | One bid's detail page                                            |
| `/signalr/*`                                 | Server clock hub (due-date countdown), not data                  |

Grid request body (form-encoded): `view=bid_layout_first_view`, `grid=bid_grid`, `CurrMenu=Bids`,
`settings[Page]=<n>`, `settings[PageSize]=50`, `CurrUser=0`, `dom=1`, plus empty `mode`, `id`, ... fields.
Response: `{"StatusCode":1,"Message":"<JSON string>"}`; the inner JSON has `Data`, `TotalCount` (217 on
2026-12-06), `UniqueCount`, `aggregates`.

## Fields (`Data[]`)

| Field                                      | Type / example                                         |
| ------------------------------------------ | ------------------------------------------------------ |
| `FullBidView_Id`                           | int, `211603`                                          |
| `FullBidView_GuidId`                       | GUID, detail page key                                  |
| `FullBidView_Number`                       | string, county bid number `2211300` (the key)          |
| `FullBidView_Title`                        | string                                                 |
| `FullBidView_CalculatedAdjustedStatus`     | int; shown as `Open for Bidding`, `Closed to Bidding`, awarded |
| `FullBidView_BidTypeName`                  | e.g. `Trans - Low Bid - Public`                        |
| `FullBidView_ContactInformation`           | HTML with staff names and emails                       |
| `FullBidView_AvailableDate`, `FullBidView_ClarificationDeadline`, `FullBidView_DueDate`, `FullBidView_CancelDate`, `FullBidView_AwardDate` | local time, no zone (`2026-12-08T20:00:00` shown as 2:00 PM, so these look like UTC) |
| `FullBidView_AwardeeList`                  | array of company names, e.g. `["Valley Paving, Inc"]`  |
| `FullBidView_Process`                      | int; `2` = "One Step Unsealing"                        |
| `FullBidView_CategorySummary`              | NAICS codes, truncated (`237310, 237310, 237310...`)   |
| `FullBidView_ServiceAreaSummary`, `FullBidView_ShowDescription`, `FullBidView_BaseCurrency*` | display fields |

## Size and freshness

217 bids (open, closed and awarded, history included), 50 per page. New bids weekly; bids open Tuesdays at
2 p.m. Incremental: page newest first by number and stop at a known, unchanged bid.

## Quirks

- `AwardeeList` holds names only; join to businesses and licenses by name (no ID).
- Dates carry no zone; compare with the page's shown time to confirm UTC before ingesting.
