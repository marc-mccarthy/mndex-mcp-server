# Secretary of State Business Data

Created: 2026-12-07 · Last updated: 2026-12-07

The Office of the Minnesota Secretary of State (OSS) keeps the state's business filings: corporations, LLCs,
partnerships, cooperatives, nonprofits, assumed names, name reservations and trademarks, with their officers,
registered agents and addresses. It sells them as bulk files and shows them one at a time in Business Filings
Online (`https://mblsportal.sos.mn.gov/Business/Search`). Registry entry: `sos-business-data`.

Result: `cost_model: paid`, `automation_allowed: no`, `status: needs-human`. MNdex's free version cannot use it.

## Products

From the [Business Data Available](https://www.sos.mn.gov/business-liens/business-liens-data/business-data-available)
page (saved as `samples/sos-business-data/business-data-available.html`):

| Product | What it holds | Price | How |
| ------- | ------------- | ----- | --- |
| Business Bulk Data, non-commercial | Same as the commercial file | No charge | "If you are a member of the news media, a journalist, a researcher or have a non-commercial use for this data, you may receive the data at no charge." MNdex is sold, so it does not qualify. |
| Business Bulk Data, commercial | "master data, filing data, and filing party and address data", CSV in a zip | "Bulk Business Data Order Fee: $710" | Request form, signed license agreement, fee and a registered MBLS online account. "Data is purchased in bulk as a one-time set of records." "The Bulk Business Data File is created at the beginning of each month." |
| Active Business Data | "the business name and the primary address on record for each active business", CSV in a zip | "Active Business Data Onetime request $30.00"; "(Ongoing weekly order) $30.00 will be debited from client account each week." | Order form and a registered user account |
| Name Search Requests | Business records listing a person or organization | "There is a $35 fee for each name searched." | Request form |

The file layout is in the
[Business Bulk Data Implementation Guide](https://www.sos.mn.gov/media/d3skshdo/business-bulk-order-implementation-guide-and-record-layout.pdf)
(not fetched; see below).

## Terms

[Electronic Media License Agreement](https://www.sos.mn.gov/media/5125/business-bulk-la.pdf) (rev. 5/5/2026, saved as
`samples/sos-business-data/business-bulk-la.pdf`):

- A.1: "OSS GRANTS TO THE Licensee a non-exclusive, non-transferable license to publish and make available in the
  normal course of its business to its customers ... Nothing in this agreement prohibits Licensee from charging its
  customers a fee for access to the Records."
- B.2: "This agreement does not provide for any updates of the Records. Any provision for updating the file
  information shall be covered by a separate agreement."
- C.1: "Licensee shall be allowed to use the Records only in the normal course of its business, except that Licensee
  may not resell in bulk or repackage in bulk any substantial part of the Records. Licensee shall not sub-license
  the Records without the express written consent of OSS."
- D.7: "Records cannot be presented by a User as the 'Official' Records of OSS. ... Records may state that they were
  obtained from the computerized files of OSS."
- Addendum A covers assumed names, business corporations, cooperatives, LLCs, LLPs, LPs, name reservations, nonprofit
  corporations and trademarks, domestic and foreign.

So a licensed MNdex could answer tool calls from the data and charge for them, but not hand out bulk exports.

[Web Site Terms and Conditions of Use](https://www.sos.mn.gov/about-the-office/about-the-office/web-site-terms-and-conditions-of-use)
(not fetched, because the site blocked MNdex by then; wording from a search engine's excerpt of the page): "data
scraping and data collection by Users, either with or without the use of 'bots' ... is strictly prohibited", with an
exception for "journalists, researchers, members of the media or persons with non-commercial uses, requesting the
MBLS Database"; bulk data "once purchased may be used in the ordinary course of the business of the User, all
pursuant to the Bulk Data User Agreement"; and headless, programmatic, unattended or automated browsers "will be
blocked unless an exemption is arranged". The owner should read the page in a browser to confirm.

## What discovery fetched

On 2026-12-07, before the terms were known: the Business Data Available page, the license agreement PDF and the
commercial request form PDF (all saved). The next two requests (New Business Filings 2026, Minnesota Business
Snapshot Data) got a Radware bot challenge (`validate.perfdrive.com`) instead of the page, and so did three pages
fetched through a web-reading agent. Business Filings Online was read once by that agent (a search form only; no
results fetched). Nothing more is fetched from `sos.mn.gov` or `mblsportal.sos.mn.gov` (HARD RULE 2).

The New Business Filings pages (2007 to 2026) and Snapshot Reports may be monthly counts or record lists; that was
not seen. Even if free, the site terms forbid collecting them with a bot.

## Free routes for business names

Business names, with no SOS file number, come from free sources evaluated next in Part 2: state vendor payments and
contract awards, DLI and professional licenses, and city business licenses.

## Owner action

Order the commercial Business Bulk Data ($710 per monthly file, signed license agreement, MBLS account), or the
Active Business Data file ($30 a week, names and primary addresses only), when paying customers justify the cost.
Ask OSS whether a recurring monthly bulk order is a separate agreement (B.2).
