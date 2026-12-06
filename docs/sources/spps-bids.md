# Saint Paul Public Schools Bids

Created: 2026-12-06 · Last updated: 2026-12-06

Open invitations to bid (ITB) and requests for proposals (RFP) from Saint Paul Public Schools (ISD 625).
The district's Advertised Bids and RFPs page
(<https://www.spps.org/about/departments/business-financial-affairs/purchasing-services/opportunities/advertised-bids-and-rfps>)
embeds an iframe from GetAll, the district's e-procurement vendor (Integratise), which serves the list as
plain HTML anyone can read. Facilities work is numbered `<fiscal year>-<seq>-FAC`, for example
`27-0032-FAC`; older food and goods solicitations use `A<six digits>-A`. Registry entry: `spps-bids`.

## Terms

- spps.org: no site terms or reuse clause found. robots.txt (`User-agent: *`) has `Crawl-delay: 5` and
  disallows `/fs/` (with exceptions) and some pages, such as
  `/about/departments/business-financial-affairs/purchasing-services/opportunities/sole-source-procurements`;
  the Advertised Bids and RFPs page is not disallowed. Cloudflare returns a 403 challenge to plain HTTP;
  Playwright loaded it.
- erfp.integratise.com: no robots.txt (404) and no terms page found; the list page carries
  `<meta name="robots" content="noindex">`. No Cloudflare: plain HTTP gets the list.
- Each solicitation's link goes to a GetAll registration form ("Create an Account": name, company, email);
  documents and details need a free GetAll account. Bids are submitted only in GetAll.

Result: `automation_allowed: unclear`, `cost_model: free`, `status: verified` for the list. Reading the
documents needs a free account the owner would have to create (`NEEDS-HUMAN`, optional).

## Endpoints

| Endpoint | Use |
| -------- | --- |
| `GET https://erfp.integratise.com/getall/agency_specific_open.asp?c=Saint%20Paul%20Public%20Schools%20ISD%20625` | Open solicitations table (all rows, no paging) |
| `GET https://erfp.integratise.com/getall/registration_initial_tmp.asp?c=<agency>&p=<number>&d=<closing date>&g=` | Per-row link: GetAll sign-up form, no details |
| `GET https://www.spps.org/about/departments/business-financial-affairs/purchasing-services/opportunities/advertised-bids-and-rfps` | District page that embeds the list (Cloudflare) |

`agency_specific_closed.asp` (a guess at a closed list) timed out after 30 seconds; no closed or awarded
list is known.

## Size and freshness (2026-12-06)

- 3 rows: two open facilities solicitations (27-0030-FAC architect RFP, invitation only, closes
  2026-12-16; 27-0032-FAC Maxfield Elementary electrical ITB, closes 2026-12-22) and a stale 2023 bakery
  ITB still listed.
- No awards on the list. Bids are also advertised in the Saint Paul Legal Ledger.

## Fields

| Column | Type | Example |
| ------ | ---- | ------- |
| Sol Name | text, `<number> - <title>` | `27-0032-FAC - Maxfield Elementary School Electrical Panel ...` |
| Type | `ITB` or `RFP` | `ITB` |
| Buyer | person name (`&nbsp;` between first and last) | district buyer |
| Synopsis | text, cut with `....` | `Login to Getall to see ITB documents ...` |
| Closing Date & Time | `M/D/YYYY at HH:MM Hours CST` | `12/22/2026 at 14:00 Hours CST` |
| Pre-Conf. Date & Time | same format, or `--` | `12/09/2026 at 08:00 Hours CST` |
| Link | URL, query holds agency, number and closing date | see endpoints |

The sample keeps the raw page (`agency-specific-open-2026-12-06.html`) and the parsed rows.

## Join keys

Solicitation number with agency `ISD 625`; the school name and a district project number
(`4180-26-01`) in facilities titles. No address, parcel or contractor.

## Quirks

- Rows are not sorted and expired rows can stay listed (the 2023 bakery ITB); filter on closing date.
- The `c` parameter is the agency's GetAll name; other GetAll agencies would use the same page with their
  own name. The support link's subject says "York County Supplier", a template leftover.
- Times say CST all year.
