# Metropolitan Council Bids

Created: 2026-12-06 · Last updated: 2026-12-06

Open RFPs, IFBs and RFQs from the Metropolitan Council (Metro Transit, Environmental Services, Metropolitan
Transportation Services, Regional Administration, Community Development). Registry entry:
`metro-council-bids`, status `needs-human`.

## Access

metrocouncil.org (Kentico CMS) sits behind Cloudflare. Plain HTTP (curl) gets 403 on the listing page and on
the notice PDFs; `robots.txt` answers 200. Headless Chrome (`pnpm capture`) and a Playwright browser pass with
no visible challenge. A Worker sends plain HTTP, so nightly ingestion would get the 403. DECISION
(`docs/progress.md`): `needs-human`, as for `mankato-permits`; sample and fixture saved so it can be built once
the Met Council allowlists MNdex or offers a feed.

- `GET /About-Us/What-We-Do/DoingBusiness/Contracting-Opportunities.aspx`: three HTML tables, each with
  columns Division, Number, Title/General Description, Issue Date, Due Date, Type:
  1. "Requests For Proposals (RFP) and Invitations For Bids (IFB)": 12 rows on 2026-12-06.
  2. "MCUB Select small business opportunities" (MCUB-certified firms only): empty.
  3. "Small contract opportunities (under $175,000)": empty.
  An empty table shows one cell, "There are no opportunities listed at this time."
- `GET /getdoc/<guid>/Number.aspx`: the Number link; answers `application/pdf`, the "00150 Advertisement for
  Bids" notice (26P300: 113,688 bytes, 1 page, file name `26P300_Ad.pdf`).
- `GET /About-Us/What-We-Do/DoingBusiness/Forecasted-Contracts.aspx`: links the Forecasted Contracting
  Opportunities PDF (not fetched).
- `GET /About-Us/What-We-Do/DoingBusiness/Council-Invoice-Payments.aspx`: a Part 2 lead (not fetched).
- `/API/GlobalNavChildMenu.ashx`, `/API/GlobalNavFullMenu.ashx`, `/API/GlobalNavUpdateCache.ashx`: site
  menu JSON, not data.

New notices also go out by GovDelivery email (`public.govdelivery.com/accounts/MNORGMETC/subscriber/new?topic_id=MNORGMETC_538`).
Documents cost $6 to download on QuestCDN and are viewable there free (`questcdn`, needs-human).

## Listing fields

| Field | Type | Notes |
| ----- | ---- | ----- |
| Division | text | `Transit`, `ES`, `MTS`, `RA`, `CD`, `LRT` (key on the page) |
| Number | text | Contract number `YYPNNN` (`26P300`); `R` suffix for a rebid (`26P114R`) |
| Number href | URL | `/getdoc/<guid>/Number.aspx`, the notice PDF |
| Title/General Description | text | May start with `NEW` (a badge) or end with `(Contracting - with Small Business Goal)` |
| Issue Date | date | `M/D/YYYY` |
| Due Date | date | `M/D/YYYY` |
| Type | text | `IFB`, `RFP`, `RFQ`, `RFI`, `PSD`, `D/B` |

## Notice PDF fields

From 26P300 (Blue Line Franklin Avenue Station Renovation Construction): bid opening date and time, project
number (62511), contract number, scope paragraph, QuestCDN eBidDoc number (10449104), pre-bid meeting,
contract administrator's name and email, "The geographical area for this notice and contract is Hennepin
County", and the dated line.

## Terms

- [Terms & Conditions](https://metrocouncil.org/Terms-Conditions.aspx): sections on web privacy, social
  media, web accessibility and data requests only; nothing on reuse, bots or scraping.
- `robots.txt`: "As a condition of accessing this website, you agree to abide by the following content
  signals"; `User-agent: *`, `Content-Signal: search=yes,ai-train=no,use=reference`, `Allow: /`; named AI
  crawlers (`ClaudeBot`, `GPTBot`, `CCBot`, `anthropic-ai` and others) get `Disallow: /`.
- Listing page: "the only information to be relied upon for a contract solicitation is the information that
  is distributed to persons listed with the Met Council as plan holders".

Result: `automation_allowed: unclear` (no reuse grant, Cloudflare blocks non-browser clients, robots content
signals), `cost_model: free`.

## Volume and incremental fetch

12 open solicitations on 2026-12-06, issued 2026-09-21 to 2026-11-30, due 2026-12-08 to 2027-01-19. Once
reachable: daily, parse the three tables, upsert by Number with content_hash, fetch each new notice PDF, and
set removed_at when a Number leaves the page. No awards or tabulations are published.

## Join keys

Contract number, project number, QuestCDN eBidDoc number (to `questcdn`), division, county from the notice.
