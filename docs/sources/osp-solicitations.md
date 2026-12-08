# Office of State Procurement Solicitations

Created: 2026-12-06 · Last updated: 2026-12-06

Open state solicitations posted by the Department of Administration's Office of State Procurement (OSP): goods
and services (including small construction projects) and professional/technical services. Landing page:
<https://mn.gov/admin/osp/vendors/solicitations-and-contract-opportunities/>. Registry entry:
`osp-solicitations`.

## Terms

- [Admin "About this Website"](https://mn.gov/admin/about/about-this-site.jsp): "State agency authored documents
  are in the public domain. Copyright and access restrictions apply." No clause on bots or scraping.
- `osp.admin.mn.gov/robots.txt`:

  ```text
  User-agent: VSE/1.0
  Allow: /

  User-agent: *
  Disallow: /
  ```

- Both `mn.gov` and `osp.admin.mn.gov` sit behind ShieldSquare (Radware) bot management: a plain HTTP client gets
  `302` to `validate.perfdrive.com` (hCaptcha). A real browser (Playwright) passes.

Result: `automation_allowed: unclear`, `status: needs-human`. Discovery read the pages in a browser, but a
Worker cannot fetch them without getting past the bot check, and MNdex does not evade bot protection. The
owner should ask OSP for a feed or for the crawler to be allowed (`docs/access-options.md`).

## Pages

| Page                                     | What it lists                                                       |
| ---------------------------------------- | ------------------------------------------------------------------- |
| `https://osp.admin.mn.gov/GS-auto`       | Goods and services postings (46 on 2026-12-06), one page, no pager  |
| `https://osp.admin.mn.gov/PT-auto`       | Professional/technical postings (17 on 2026-12-06), one page        |
| `https://mn.gov/admin/osp/vendors/solicitations-and-contract-opportunities/contracts-expiring-in-7-months/` | Contracts expiring soon |
| SWIFT Supplier Portal (`guest.supplier.systems.state.mn.us`) | Full event details and attachments; needs a supplier login (never automated) |
| Construction Virtual Plan Room           | Hosted on QuestCDN (`qcpi.questcdn.com/cdn/posting/?provider=6506969&group=6506969`); evaluated as its own source |

Both posting lists are server-rendered Drupal views (`.item-list li`), searchable by reference number only. No
JSON, RSS or API was found; the only XHR calls are ShieldSquare telemetry.

## Fields

Goods and services (`GS-auto`), per `li`:

| Label                                          | Field                     | Example                                |
| ---------------------------------------------- | ------------------------- | -------------------------------------- |
| REFERENCE NUMBER                               | `field-solicitation-number` | `37927` (OSP posting id, the key)    |
| Purchasing Agency                              | `field-agency-name`       | `Natural Resources Department`         |
| Solicitation Number                            | `field-swift-event-id`    | `2000018956` (SWIFT event id)          |
| Solicitation Event Version                     | `field-solicitation-event-version` | `1`                           |
| Title                                          | `title`                   |                                        |
| Response ... due no later than                 | `field-due-date` `<time datetime>` | ISO 8601 UTC                  |
| Ship to Information                            | address lines             |                                        |
| Description of Work                            | `field-notes`, truncated ("Partial description") |                 |
| Date This Solicitation Was Posted              | `created` `<time datetime>` | ISO 8601 with offset                 |
| Category Codes                                 | `nothing-3`, UNSPSC code(s) | `72151200`                           |

Professional/technical (`PT-auto`): REFERENCE NUMBER (`PT5191`), Contracting Agency, Solicitation Number and
Event Version (when run in SWIFT), Title, Estimated Cost (a range, e.g. `$5001-$25,000`), due date, contact Name,
TTY, Email (state staff), Notes (full text), date posted.

## Size and freshness

About 60 open postings at a time; new ones daily, each removed after its due date. Incremental by the posted
date; a removed posting would be `removed_at` (closed or withdrawn).

## Quirks

- The GS description is cut off; full text is only in SWIFT behind a login.
- Due dates are in UTC (`datetime`) while the label shows Central time.
