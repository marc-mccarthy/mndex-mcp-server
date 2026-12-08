# Anoka-Hennepin Schools Bids

Created: 2026-12-06 · Last updated: 2026-12-06

Open requests for quotes, bids, proposals and information from Anoka-Hennepin School District (ISD 11),
the state's largest district, on its Procurement page: <https://www.ahschools.us/purchasing>. Construction
work (HVAC, roofing, skylights, paving, pools) and goods and services, numbered `<fiscal year><seq><type>`,
for example `27027B` (FY 2027, bid) or `26032Q` (quote). Registry entry: `anoka-hennepin-schools-bids`.

## Terms

- No site terms of use or reuse clause found; the page's "Terms and conditions" panel is the district's
  purchasing terms for vendors.
- robots.txt (`User-agent: *`): `Crawl-delay: 5`, disallows `/page.cfm`, `/fs/` (with exceptions) and
  `const_page` queries; `/purchasing` and `/services/` are not disallowed.
- Cloudflare: the page returns a 403 challenge to plain HTTP and to `pnpm capture`'s headless Chrome.
  Playwright loaded the Procurement page once, then got a "Just a moment..." challenge on a bid post.

Result: `automation_allowed: unclear`, `cost_model: free`, `status: needs-human` (a Worker's fetch gets
the 403, as for `metro-council-bids`).

## Endpoints

| Endpoint | Use |
| -------- | --- |
| `GET https://www.ahschools.us/purchasing` | Finalsite page with four lists: Request for quotes, bids, proposals, information |
| `GET https://www.ahschools.us/services/purchasing/individual/~board/services-purchasing-request-for-bids/post/<slug>` | One bid post (not read: Cloudflare challenge) |

Older bid documents were PDFs under `https://www.ahschools.us/cms/lib/MN01909485/Centricity/Domain/12006/`
(the district's previous CMS), for example `26016B Website information.pdf` with the due date and time.

## Size and freshness (2026-12-06)

- 6 open bids, 0 quotes, proposals or information requests. FY 2026 numbering reached at least 26054B
  (per search results).
- No awards or tabulations on the page; ConstructConnect listed 26054B as awarded to Park Construction
  Company for $120,276.12.

## Fields

The list gives only the title (`#<number> <name>`) and the post URL; the post holds the advertisement
(due date and time, bid security, documents). Bid number, fiscal year and type come from the title.

## Join keys

Bid number with agency `ISD 11`; no address, parcel or contractor. Construction bids name the school.

## Quirks

- A post slug may not match its title: `#27010B` links to a `27028b-...-1796159436672` slug.
- Whether closed solicitations stay on the page is unknown; none dated before FY 2027 were listed.
