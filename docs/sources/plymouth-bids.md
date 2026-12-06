# City of Plymouth Projects Out To Bid

Created: 2026-12-06 · Last updated: 2026-12-06

The City of Plymouth (Granicus GovAccess) has a "Projects Out To Bid" page under Public Works: a button to
its QuestCDN plan room, where Engineering posts bidding documents and results, and an "Open for Bidding"
accordion listing each open project's advertisement PDF with its plan set and addenda. Registry entry:
`plymouth-bids`.

- Page <https://www.plymouthmn.gov/departments/public-works/project-spotlight/projects-out-to-bid>.
- Documents `/home/showpublisheddocument/<docId>[/<version>]` (PDF).
- Construction bids and results: QuestCDN plan room
  `https://qap.questcdn.com/qap/projects/prj_browse/ipp_browse_grid.html?projType=all&provider=7545&group=7545`
  (QuestCDN terms ban bots; never fetched, see `docs/sources/questcdn.md`). Parks bids also go through
  QuestCDN (`plymouthmn.gov/parksrfq`, per a web search; not fetched).
- No other bid or RFP list was found on the site. Plymouth is not among the `connex` agencies named in
  `docs/sources/connex.md` or its samples (the full agency list was not checked).

## Access

Akamai returns `403 Access Denied` to plain HTTP (curl, with or without a browser user agent), including
for `robots.txt`. A Playwright browser reads the pages, though one request got an Akamai challenge page
("Processing your request") and passed on the next try. The page makes no data requests of its own
(captured: Akamai mPulse, DocAccess, a font-size cookie and analytics).

## Terms

- [Digital Accessibility, Privacy Policy and Notices](https://www.plymouthmn.gov/about/digital-accessibility-privacy-policy-and-notices):
  privacy, cookies and links only; "The use of our website signifies your acceptance of this privacy
  policy." No copyright notice, reuse grant, or clause on bots, scraping or automated access.
- `robots.txt` (read in the browser): `User-agent: *` disallows `/scripts`, `/admin` and `/*.asmx*` (every
  letter-case variant); Baiduspider and Yandex are disallowed entirely. The bid page is allowed.

Result: `automation_allowed: unclear` (no terms either way, but an Akamai bot block), `cost_model: free`,
`status: needs-human`, priority 2: the page is readable only in a browser, so a Worker cannot ingest it until
the city allowlists MNdex or offers a feed, the same as `carver-county-bids`.

## Fields

The `.accordion_widget` element holds one `.accordion-item` ("Open for Bidding"). In its `.inner-content`:

- each `<p><a>` is a project: link text is the title (`City of Plymouth - Public Safety Roof Replacement Area
  E & F`), `href` the advertisement PDF.
- the `<ul>` after it lists attachments (plan set, addenda), each `<li><a>` with title and PDF link.

No bid number, due date, or estimate on the page; those are in the PDF and on QuestCDN. `document.lastModified`
gave `12/05/2026 17:04:41`.

## Size and freshness

1 open project on 2026-12-06 (with a plan set and one addendum). Incremental: read the accordion daily, diff
projects by advertisement document id; a project gone from the list gets `removed_at`.

## Quirks

- Document URLs end in a version number that changes when the file is replaced; key on the first number.
- Only Engineering projects appear; service RFPs (a solar RFP and a climate plan RFP turned up in a web
  search) are posted elsewhere or only while open.
