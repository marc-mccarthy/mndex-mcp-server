# Ramsey County Open Opportunities

Created: 2026-12-06 · Last updated: 2026-12-07

Ramsey County lists a few solicitations (mostly social services and grants) under "Open opportunities" and
"Closed opportunities" on its own site:
<https://www.ramseycountymn.gov/businesses/doing-business-ramsey-county>. Most county solicitations are on
DemandStar instead (`docs/sources/demandstar.md`). Registry entry: `ramsey-county-opportunities`.

## Terms

- `www.ramseycountymn.gov/robots.txt`: `User-agent: *` with `Disallow:` for `/search`, `/admin`, `/user`,
  `/login`, `/sites/`, `/health`, `*.pdf` and `*.aspx`; the pages and `/_next/data/` used here are allowed.
- The footer's "Terms of Use" link opens the county's HIPAA privacy notice, which has no site terms. The footer
  says "© 2026 Ramsey County, MN", with no reuse terms.
- Plain HTTP gets 200 for pages and JSON. The site loads a Cloudflare bot-detection script in browsers, but no
  challenge was served.

Result: `automation_allowed: unclear` (no reuse terms), `status: verified`, priority 3 (two open items).

## Endpoints

The site is Next.js over a Drupal backend (`content.ramseycountymn.gov`).

| Endpoint                                                                              | Use                                    |
| ------------------------------------------------------------------------------------- | -------------------------------------- |
| `GET /businesses/doing-business-ramsey-county`                                        | Listing page, HTML                     |
| `GET /_next/data/<buildId>/en/businesses/doing-business-ramsey-county.json`           | Listing as JSON                        |
| `GET /_next/data/<buildId>/en/businesses/doing-business-ramsey-county/<slug>.json`    | One opportunity as JSON                |
| `GET https://content.ramseycountymn.gov/api/alerts/www`                               | Site alerts, not data                  |

`<buildId>` changes on each deploy: read it from the HTML page's `/_next/static/<buildId>/_buildManifest.js`
script tag, then fetch the JSON. No paging; the listing is one page. Each HTML page also embeds the same
`pageProps` in its `<script id="__NEXT_DATA__">`, so `src/ingest/ramsey-county-opportunities.ts` reads the HTML
pages and never needs the build id.

## Fields

Listing (`pageProps.nodeResource`): `__typename` `NodeLandingPage`, `id`, `path`, `title`, and
`content[0].body.processed`, HTML whose `<h2>Open opportunities</h2>` and `<h2>Closed opportunities</h2>` lists
link each opportunity (`href` path, `data-entity-uuid`, link text).

Detail (`pageProps.nodeResource`): `__typename` `NodeBasicPage`, `id` (Drupal node id, the key), `path`,
`title`, `status` (published), `summary`, `requiredPageDepartment.name`, and `content[]` paragraphs with
`body.processed` HTML: description, estimated value, "How to apply" with the due date in prose, evaluation
criteria and a Schedule table (Milestone, Date).

## Size and freshness

2 open and 6 closed on 2026-12-06. Changes a few times a month. Incremental: fetch the listing daily, fetch
details for new or changed links, mark `removed_at` when a link leaves both lists.

## Quirks

- Due dates are prose (`Dec. 15, 2026`, `3 p.m. CST`) in the body or the Schedule table, so parsing is fuzzy. The
  two can disagree: on 2026-12-07 one page said `5 p.m. CDT on December 15, 2026` in the prose and `5 p.m. CST` in
  the Schedule; ingestion reads the prose and treats either zone label as Minnesota time.
- Emails are Cloudflare-obfuscated in the rendered HTML (`/cdn-cgi/l/email-protection`).
- No awardees.
