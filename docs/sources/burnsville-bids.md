# City of Burnsville Bids and RFPs

Created: 2026-12-06 · Last updated: 2026-12-07

The City of Burnsville's "Bids and RFPs" page (CivicPlus, a plain content page; the Bids module is off, so
`/bids.aspx` is a 404) links its QuestCDN plan room for "Projects out for Bids" (provider 7093, listed in
`docs/sources/questcdn.md`; never fetched) and lists Requests for Proposal as Document Center PDF links. The
page says it is the city's "alternative means to disperse public requests for bids, requests for proposals and
requests for information" under Minn. Stat. 331A.03 subd. 3. Burnsville also has 37 awards in `connex`.
Registry entry: `burnsville-bids`.

- Page <https://www.burnsvillemn.gov/501/Bids-and-RFPs>.
- RFP links `/DocumentCenter/View/<id>/<slug>`, text `(<project>) <title>`: 6 on 2026-12-06, all park
  playground replacements (`27-409` to `27-414`), dated November 25, 2026 on the PDF cover.
- Email alerts through GovDelivery and Indigov (subscribing is a form; never submitted).

## Terms

- [Copyright page](https://www.burnsvillemn.gov/copyright) footer: "© 2006-2026 Burnsville and its
  representatives. All rights reserved." No terms of use, reuse or bot clause.
- `robots.txt`: the CivicPlus default with `Crawl-delay: 10`; the group naming AI and SEO crawlers
  (`ClaudeBot` and others) disallows `/bids.aspx`, which is unused here. The page itself is allowed.
- Plain HTTP gets 200; no bot check.

Result: `automation_allowed: unclear` (all rights reserved, no reuse terms), `cost_model: free`,
`status: verified`, priority 3 (RFPs only, no dates or awards on the page; construction bids on QuestCDN).

## Fields

Per RFP: city project number, title, Document Center URL and id. The due date and scope are only inside the
PDF. No status, awardee or history: RFPs vanish when they close.

## Size and freshness

6 open RFPs on 2026-12-06. Incremental: fetch the one page daily; key by project number, mark entries that
disappear as removed.

## Ingestion

`src/ingest/burnsville-bids.ts` reads only the links under the "Requests for Proposal" heading, keyed by
project number (else `document:<id>`), as open `rfp` rows with the PDF in `documents`. It never fetches the PDFs,
so `due_text` stays empty. A page without the heading throws instead of marking every row removed.
`fixtures/burnsville-bids.json` holds a synthetic copy of the section's markup as `page_html`.
