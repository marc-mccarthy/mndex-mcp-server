# Hennepin County Supplier Portal

Created: 2026-12-06 · Last updated: 2026-12-06

Hennepin County posts its goods, general services, professional services and grant solicitations on an
Oracle PeopleSoft Supplier Portal: <https://supplier.hennepin.us/>. Construction and transportation bids
are on ProcureWare instead (`docs/sources/hennepin-procureware.md`). Guests see open events, a search over
all events (876 awarded, history included) and bid tabulations with no login; responding needs an account.
Registry entry: `hennepin-supplier-portal`.

## Terms

- `supplier.hennepin.us/robots.txt` returns 404, so no crawler rules.
- No terms of use on the portal or on hennepincounty.gov (checked the footer, the privacy page and
  `/disclaimer`, which is 404). Every county page carries "© Copyright 2026 Hennepin County. All rights
  reserved", with no reuse terms.
- [Supplier Portal help](https://www.hennepincounty.gov/services/business-support/contracting-county/supplier-portal-help):
  "Vendors don’t have to register to view open solicitations, but must register to submit a response."
- Plain HTTP (no browser) reads the list, the detail and the event search pages; no bot check.

Result: `automation_allowed: unclear` (the copyright line leaves reuse unclear), `status: verified`. Ask
Hennepin Purchasing to confirm republishing or for a feed (`docs/access-options.md`).

## Endpoints

All on `https://supplier.hennepin.us/psc/fprd/SUPPLIER/ERP/`. PeopleSoft serves HTML, not JSON; every action
is a form POST back to the same component with `ICAction` set to an element id, `ICStateNum` (page state
counter) and `ICSID` (session id), both read from hidden fields of the previous response. A cookie jar keeps
the guest session (`*-PORTAL-PSJSESSIONID`, F5 cookies): a cookie-less GET of the list answers 302 to the same
URL with `?&` and sets the session cookie. A row's detail POST needs only `ICType=Panel`, `ICElementNum=0`,
`ICStateNum`, `ICAction` and `ICSID` (checked 2026-12-06); it moves the page state on, so the next row needs a
fresh list GET. `samples/hennepin-supplier-portal/open-events.html` and `event-detail.html` are the raw pages.

| Endpoint                                                   | Use                                                         |
| ---------------------------------------------------------- | ----------------------------------------------------------- |
| `GET c/SCP_PUBLIC_MENU_FL.SCP_PUB_BID_CMP_FL.GBL`          | Open events list (6 on 2026-12-06), one HTML grid           |
| `POST c/SCP_PUBLIC_MENU_FL.SCP_PUB_BID_CMP_FL.GBL`         | Row action `ICAction=SCP_COSP_WK_FL_DESCR$<n>`: event detail |
| `POST c/AUC_MANAGE_BIDS.AUC_RESP_INQ_AUC.GBL`              | Event search: business unit `HNCTY`, event ID, name, type (Auction, RFx), status (Awarded, Cancelled, Not Awarded, Pending Award, Posted), start and end date ranges, item description, category |
| `GET c/AUC_MANAGE_BIDS.AUC_RESP_INQ_DTL.GBL?Page=AUC_RESP_INQ_DTL&Action=U&AUC_ID=<id>&AUC_ROUND=<n>&AUC_VERSION=<n>&BIDDER_ID=9999999999&BIDDER_LOC=1&BIDDER_SETID=HNCTY&BIDDER_TYPE=B&BUSINESS_UNIT=HNCTY` | One event's guest view by ID, any status; plain GET works |
| `GET c/HC_AUC.HC_BID_TABU_FL.GBL`                          | Bid tabulations list (4 recent closed events)               |
| `GET s/WEBLIB_PTGPLT.ISCRIPT1.FieldFormula.IScript_GroupletBuilder?PTPPB_GROUPLET_ID=<tile>` | Homepage tiles (`HC_FS_SS_NEWS`, `HC_BID_TABULATIONS`); not data |
| `GET c/NUI_FRAMEWORK.PT_LANDINGPAGE.GBL`                   | Guest homepage                                              |

Paging: the list and search grids return every row in one page (`1-876 of 876`).

## Fields

List grid (element ids, row suffix `$<n>`): `SCP_PUB_AUC_VW_AUC_NAME` (name, cut at 50 characters),
`SCP_PUB_AUC_VW_AUC_ID` (event ID, the key), `HC_AUC_TP_OP_VW_XLATLONGNAME` (Commodities/Goods, General
Services, Professional Services, Grant/Loan Application), `SCP_COSP_WK_FL_SCP_STRT_DATE_CHAR` and
`SCP_COSP_WK_FL_SCP_END_DATE_CHAR` (`MM/DD/YYYY hh:mm AM CST` text).

Detail (`$0`): `SCP_P_AUCDTL_VW_AUC_ID`, `_AUC_NAME`, `_AUC_STATUS` (Posted, Awarded ...), `_DESCRLONG` (full
text with due dates and contacts), `_SCP_STRT_DATE_CHAR`, `_SCP_END_DATE_CHAR`, `_AUC_ROUND`, `_AUC_VERSION`,
`_AUC_FORMAT` (Sell), `_AUC_TYPE` (RFx, Auction), `_MULTIPLE_BIDS_FLG`, `_NAME1` (contact),
`PO_OPRDEFN_VW_OPRDEFNDESC` (buyer), `SCP_COSP_WK_FL_DESCR5` (sealed), `PYMT_TR_EFF_VW_DESCR` (payment
terms), and bid lines (`SCP_COSP_WK_FL_QTY_REQ_C` quantity, line description).

Search results: event ID (`HNCTY-<id>`), name, type of opportunity, format, type, status.

## Size and freshness

About 6 open events at a time; 876 awarded events in history. New events weekly. Incremental: the open list
each day (key by event ID, `removed_at` when it leaves the list, status from the detail), plus a weekly
event search by end date for status changes.

## Quirks

- No awardee name or award amount anywhere a guest can see, so no contract award signal; bid tabulations
  open the guest bid-line view, without bidder names or prices.
- Event IDs prefix the type: `CFB` goods, `NFB` general services, `PFP` professional services, `GFP` grants.
- Times are text with a zone (`CST`/`CDT`); parse them to UTC.
- Buyer and contact names are county staff, as published.
