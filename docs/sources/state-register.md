# Minnesota State Register

Created: 2026-12-06 · Last updated: 2026-12-10

The official weekly publication of the Executive Branch (Minn. Stat. ch. 14, Minn. R. ch. 1400), published
every Monday by the Department of Administration's Communications Division. Registry entry:
`state-register`. MNdex reads three of its sections:

- **State Contracts**: state agency professional/technical solicitations. Formal ones (estimated value over
  $50,000) "must be published in the State Register"; informal ones ($5,000 to $50,000) may be published here
  or on the OSP site (`osp-solicitations`). Also state real estate bids (farmland leases) and standing
  notices (Minnesota State, MnDOT P/T contracting).
- **Non-State Public Bids, Contracts & Grants**: bids, RFPs and RFQs from any tax-supported body (watershed
  districts, the Metropolitan Airports Commission, school districts) and their construction managers.
- **Official Notices** (Part 3, into meetings): state boards' and agencies' meeting notices and public hearings.
  Issue 51:22 (SR pages 707 to 709) held five: an "Official Meeting Notice" of the Executive Council, State Board
  of Investment and Land Exchange Board ("will meet on Thursday, December 10, 2026, at 12:00 p.m."), a DEED
  notice of public hearing on a Minnesota Forward Fund award (place, time, project, amount), a DHS Medical
  Assistance rate notice, an OEMS ambulance application notice and a MnDOT and Metropolitan Council request for
  feedback. Same layout as the bid sections (agency, division, notice title, body), so `parseIssue` can read it
  by adding the section name; meeting date, time and place are in the body text.

Other sections (rules, orders, grants) are out of scope; Proposed Rules notices also carry rule hearing dates.

## Endpoints

- `https://mn.gov/admin/bookstore/register.jsp`: the official page, linking only the latest issue PDF; the
  archive list loads from `/admin/rest/html/State Register?id=36-11810...` and an RSS feed at
  `/admin/rest/rss/State Register?id=36-11757...`. All three sit behind the mn.gov ShieldSquare bot check:
  the page answered plain HTTP once with 200, then every request (page, list, RSS) got a 302 to
  `validate.perfdrive.com` (hCaptcha), and headless Chrome got the captcha too. Not used for ingestion.
- `https://www.revisor.mn.gov/state_register/`: the Revisor's index of every volume, 1 to 51 (plain HTML,
  200 to plain HTTP).
- `https://www.revisor.mn.gov/state_register/<volume>/`: one table row per issue: number (link), date
  (`Nov&nbsp;30,&nbsp;2026`) and page range (`641&nbsp;-&nbsp;718`). A volume runs July to June (Volume 51
  started Monday, July 6, 2026); 22 issues on 2026-12-06.
- `https://www.revisor.mn.gov/state_register/<volume>/<number>/`: a 302 to the issue PDF on mn.gov, for
  example `https://mn.gov/admin/assets/SR51_22_tcm36-776013.pdf` or, for older ones,
  `.../SR45_1%20-%20Accessible_tcm36-439107.pdf`. The `tcm36-<n>` id is not predictable, so always follow
  the redirect.
- `https://mn.gov/admin/assets/<file>.pdf`: the issue PDF. Plain HTTP gets 200 (no bot check on
  `/admin/assets/`), with `ETag` and `Last-Modified` for conditional requests.
- `https://www.revisor.mn.gov/state_register/<volume>/pdf/`: per-issue PDFs for Volumes 1 to 40 (not
  fetched; history only).

## Issue PDF format

Issue 51:22 (2026-11-30) is 17,613,094 bytes, 78 pages (SR pages 641 to 718), mostly the full-page cover
photo. The text is real text (not scanned) in compressed object streams (`/Type/ObjStm`), one Tj per word, in
simple fonts whose ToUnicode maps declare two-byte codes; `src/ingest/pdf.ts` reads it. Page N of the PDF is SR
page (first page + N - 1). The Contents page (PDF page 3) is set in two columns and is not used.

Font sizes mark the structure, the same in every Volume 51 issue checked (1, 5, 10, 13, 15, 20, 21, 22, 23):

| Size (pt) | Text |
| --------- | ---- |
| 24 | Section heading; repeated as the running heading at the top of every page of a section |
| 15 to 16 | Agency heading (may wrap to a second line); 15 pt also on full-page advertisements |
| 14 | Division heading |
| 12.5 | Notice title (may wrap) |
| 10 | Body |
| 12 | Footer (`(Cite 51 SR 711)...`), below y 60 |
| 0.58 of its line | Superscripts (`14th`): 5.83 pt in body text, 7.29 pt in a title |
| 1.84 to 4.11 | Page logo (`Minnesota` over `State Register`), above the footer on some pages |

A page with no running heading is an advertisement page: it is skipped and ends the notice before it. A 21 pt
line inside a section (`Subscribe to the Minnesota State Register`) is an advertisement too and ends the section.

The parser drops all text under 7 pt (body superscripts and the page logo, which would otherwise end the notice above
it as `... Minnesota State Register`). A superscript sits a few points above the line it belongs to, so it groups as
a line of its own. The parser also drops a line set at most 0.75 of the size of the line just below it and raised
above that line by less than its own size, so a title reads `2026 34 Avenue` for `2026 34th Avenue`. The 7 pt cutoff
alone is not enough: issue 51:13 (PDF page 102, 51 SR 460) has a 7.29 pt `th` in the title `Notice of Call for Bids
for 2026 34th Avenue Sanitary Sewer Replacement`, which it kept as body text between the agency heading and the title,
and so failed the whole issue (`has text before any notice title`). On issues 51:1, 5, 10, 13, 15, 20, 21, 22 and 23
the two rules together change only 51:13, which now gives 20 notices.

An ordinal superscript (`st`, `nd`, `rd`, `th`) that starts within 1 pt of where a number ends (by its glyph widths),
at most 0.75 of its size and raised less than its own size, is first moved onto that number's line, so a body reads
`704 S 2nd Street` and a due date `December 14th` (51-5 page 14, 51-20 page 13); `DATE` accepts the suffix. Any other
superscript (the `TM` of `eBidDoc`, which `eBidDoc(TM)? #` also reads when printed as plain text) is still dropped.
On issues 51:1, 5, 10, 15, 20, 21 and 22 this changes no notice count, title or record id; one 51-5 notice gained its
due date and one its QuestCDN id. Items with no glyph widths are never joined.

Each notice in the two sections:

| Field | Type | Notes |
| ----- | ---- | ----- |
| section | text | `State Contracts` or `Non-State Public Bids, Contracts & Grants` (the running page header) |
| agency | text | Bold heading: the issuing agency or firm (`Metropolitan Airports Commission (MAC)`, `JE Dunn Construction`) |
| division | text | Optional sub-heading (`Division of Energy Resources`) |
| title | text | The notice title (`Notice of Call for Bids for 2027 ARFF 1 Garage Door Replacement`) |
| body | text | Free text: description, due date and time, contact person and email, where to get documents |
| page | integer | SR page; with volume this is the citation (`51 SR 716`) |

Fields inside the body are not uniform. MAC notices carry a label block (`MAC Contract No.:`,
`Bids Close At:`, `Project Name:`) and a QuestCDN eBidDoc number; most others give a due date in prose
("no later than 2:30 p.m. on Tuesday, December 29, 2026"). Store the full body and extract due date,
reference number and links with patterns; keep the raw body for search. Contact names and emails are kept as
published.

Issue 51:22 had 5 State Contracts notices and 5 Non-State notices (sample:
`samples/state-register/issue-51-22-notices.json`); 51:21 had 12 pages in total.

## Terms

- `www.revisor.mn.gov/robots.txt`: `User-agent: *` disallows only `/alpha/`, `/beta/`,
  `/search/doc_result.php`, `/bills/status_results.php` and `/rules/status/result`. `/state_register/` is
  allowed. No terms of use page found on the Revisor site.
- `mn.gov/robots.txt`: `User-agent: *` disallows `/cgi-bin`, `/cgi-sys`, `/cd_upload/Search` and two
  law-library paths, with `Visit-time: 0000-1200` and `Request-rate: 10`. `/admin/assets/` is allowed.
- [Admin "About this Website"](https://mn.gov/admin/about/about-this-site.jsp): "State agency authored
  documents are in the public domain. Copyright and access restrictions apply."
- The issue PDF: "Copyright © 2026 Communications Division, Department of Administration, State of
  Minnesota." and "Judicial Notice Shall Be Taken of Material Published in the Minnesota State Register".
  "Single issues are available electronically via PDF for free." The paid items are print copies, an
  "Online subscription – $180" (early view, links, index) and affidavits of publication ($15).
- Non-State notices are written by the local bodies, not the state.

Result: `automation_allowed: unclear` (public domain claim, but a copyright line and "access restrictions"
with no detail), `cost_model: free` (single issue PDFs are free; the $180 subscription only adds early view
and an index).

## Volume and incremental fetch

- Weekly, every Monday (no issue some holiday weeks; the production schedule PDF lists dates). About 5 to 15
  bid notices an issue, so roughly 300 to 600 a year.
- Ingestion (`src/ingest/state-register.ts`, weekly): read the Revisor index for the newest volume and that
  volume's page, then each issue not yet loaded, oldest first: follow its 302 to the mn.gov PDF, cut the two
  bid sections by font size and upsert one row per notice. The first load backfills the current volume only.
  When a new volume starts in July, the rest of the previous one is read first. mn.gov is fetched only inside
  its robots.txt `Visit-time` (00:00 to 12:00 UTC); outside it the source waits for the next tick.
- One row per notice, keyed `<agency_id>:<division>:<lowercased title>`, because most notices run in two or
  three issues in a row (and the Minnesota State and MnDOT standing notices every week). A rerun updates the row:
  `posted_at` stays the first issue's date, `source_as_of` and `detail_url` (`<pdf>#page=<n>`) follow the latest
  issue, and only a change in the notice's text, deadline or links sets `changed_at`. Each run closes `open`
  notices whose deadline has passed. Nothing is marked removed.
- The deadline is the latest date printed near deadline words ("due", "deadline", "no later than", "close",
  "received", ...) that has a time, skipping question, pre-bid, meeting and bid opening dates; a date with no
  year is the next one after the issue date. With no time printed, `due_text` keeps the date and `due_at` is
  empty. `agency_number` is the first contract, project, docket or bid number; `questcdn_id` the eBidDoc number;
  `contact` the emails (QuestCDN's help address dropped); `documents` the links.
- Live check (2026-12-06): issues 51:1, 51:5, 51:10, 51:15, 51:20, 51:21 and 51:22 give 62 notices, every
  deadline matching the printed text. One Lake Superior College notice in 51:5 prints "August 7, 2025" for a
  2026 deadline and is stored as printed.
- The PDF is up to about 20 MB, under the Worker's 128 MB memory.
- Official Notices go to meetings, read in the same pass as the bids. A notice is a meeting when its title names a
  meeting or hearing and its body prints a date within 80 characters after a meeting word ("meet", "meeting",
  "hearing", "held", "convene"); the first such date is `meeting_date` and the time printed nearest it is
  `meeting_time_text` (`12:00 PM`). Others (rate notices, application notices) are skipped. Keyed like a bid
  notice plus the meeting date, since a board reuses its title every meeting. The agency heading is `body`, the
  whole body `agenda_text`, the page link `detail_url` (unhashed, follows the latest issue). A heading with no
  agency or text before any title in this section is skipped instead of failing the run, so an odd notice never
  stops the bids; the layout checks stay strict in the bid sections. The section's layout was not checked against
  a live issue when this was built (mn.gov's visit time had passed).

## Join keys

- agency name to `agencies`; MAC contract numbers and QuestCDN eBidDoc numbers to `questcdn` postings and to
  any MAC award source found later; MPUC docket numbers; contact emails.
- No parcel, address or license number.
