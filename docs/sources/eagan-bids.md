# City of Eagan Bids and RFPs

Created: 2026-12-06 · Last updated: 2026-12-07

The City of Eagan's "Ads for Bid, Public Notices & Requests for Proposal" page (Joomla) has three parts: a link
to the city's QuestCDN plan room for current Public Works bids (provider 7193, listed in
`docs/sources/questcdn.md`; never fetched), a "Bids Previously Received" list, and RFPs/SOQs ("No current
RFPs/SOQs." on 2026-12-06). Eagan also has 22 awards in `connex`. Registry entry: `eagan-bids`.

- Page <https://cityofeagan.com/rfp> (`dateModified` 2026-11-18 in its JSON-LD).
- "Bids Previously Received": 9 entries on 2026-12-06 (Sep 2025 to Oct 2026), each one sentence: "Bids were
  received on <date> for City Contract <NN-NN>, <title>. On <date> the City Council awarded the contract to
  <company> for the base bid in the amount of $<amount>." Most link the Ad for Bid PDF.
- Ad for Bid PDF `/images/PublicWorks/Eng/<NN-NN>AdforBid.pdf` (one at `/images/24-10AdforBid.pdf`): title,
  city project number, bid items with quantities, the QuestCDN project number (`10250467`), bid deadline,
  plan fee and where it was published (St. Paul Pioneer Press and QuestCDN).
- No list of open bids on the page itself: open Public Works bids are only on QuestCDN, so this source gives
  awards (awardee and amount, a join key to `dli-licenses` by company name) more than new bids.

## Terms

- Footer "© 2016 - 2026 Eagan, Minnesota". The [privacy policy](https://cityofeagan.com/privacy-policy) covers
  the Data Practices Act and what the site logs; no terms of use, reuse or bot clause.
- `robots.txt`: the Joomla default plus calendar paths; `/rfp` is allowed, but `Disallow: /images/` covers the
  Ad for Bid PDFs.
- Plain HTTP gets 200 for most user agents. On 2026-12-07 the site dropped the connection (HTTP/2
  `PROTOCOL_ERROR`, "Network connection lost." in a Worker) for `Mozilla/5.0 (compatible; MNdex/1.0; ...)`, both
  the production and the local live check value, from curl and from workerd alike, but answered 200 for curl's
  default agent and for `MNdex/1.0`. It is a filter on the agent, not a dropped connection a retry fixes, so
  `src/ingest/fetch.ts` sends this host the same agent without the wrapper: `Mozilla/5.0 (compatible; MNdex/1.0;
  +<contact>)` becomes `MNdex/1.0 (+<contact>)`, which answered 200 on 2026-12-07.

Result: `automation_allowed: unclear` (the PDFs sit under a disallowed path), `cost_model: free`,
`status: verified`, priority 2.

## Fields

Per entry: contract number (`27-06`), title, bids-received date, award date, awardee, base-bid amount, Ad for
Bid URL. No IDs beyond the contract number. RFPs, when listed, are free text.

## Size and freshness

9 awards listed on 2026-12-06; old entries drop off. Updated when the council awards (a few a month in the
season). Incremental: fetch the one page daily and key entries by contract number; keep dropped entries.
Ingestion reads only this list, not the RFP section (free text, empty so far) or the Ad for Bid PDFs (under the
disallowed `/images/`); an entry with no award sentence yet is stored as a closed bid.
