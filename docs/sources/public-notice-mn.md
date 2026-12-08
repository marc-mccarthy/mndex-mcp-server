# Public Notice Minnesota

Created: 2026-12-06 · Last updated: 2026-12-06

`www.mnpublicnotice.com`, run by the Minnesota Newspaper Association (MNA): a statewide repository where
Minnesota newspapers upload the legal notices they print, including advertisements for bids from cities,
counties, school districts and other public bodies. Registry entry: `public-notice-mn`.

## Pages seen

Discovery fetched only `robots.txt`, the home page and the terms page (HARD RULE 2), each once with plain
HTTP. The home page (`/default.aspx`, redirected through an ASP.NET cookieless session path
`/(S(<session>))/default.aspx`) is an ASP.NET WebForms search: keyword with Any Words / All Words / Exact
Phrase, a county checklist (all 87), publication and date filters, posted back with `__doPostBack`. Other
links: `/Search.aspx`, `/Details.aspx`, `/Archive/ArchiveSearch.aspx`, `/Publications.aspx`,
`/Public-Notice-Law.aspx`, `/Help.aspx`, and "Smart Search" (`/SmartSearchSignup.aspx`, `/authenticate.aspx`),
a sign-in feature for saved searches and email alerts. None of these were fetched.

## Terms

[Terms of Use](https://www.mnpublicnotice.com/Terms-of-Use.aspx):

- §1: "MNA grants you a non-exclusive, non-transferable, terminable, limited right to access and use this Site
  for your personal, non-commercial use only. You agree (a) not to copy, reproduce, republish, upload, create
  derivative works, post, transmit or distribute ... any content on the Site for commercial purposes; ... and
  (d) except with MNA's written consent, not to frame, link, associate with advertisements or commercially
  exploit this Site or Site content."
- §3: "No other use is permitted. You may not, for example, incorporate the content in any database,
  compilation, archive or cache. You may not modify, copy, distribute, transmit, display, perform, reproduce,
  publish, reuse, resell, license, create derivative works from, transfer, or sell any information ...
  obtained from this site."
- §2: "MNA does not charge newspapers a fee to upload these notices"; "Minnesota newspapers are not required
  by law to upload notices to this Site."

`robots.txt`: `User-agent: *` allows `/` except code folders, but a named group disallows `/` for
`anthropic-ai`, `ClaudeBot`, `Claude-Web`, `GPTBot`, `CCBot`, `Scrapy` and other AI and scraper crawlers.

Result: `automation_allowed: no` (storing the content in any database or cache is forbidden, and the robots
file shuts out AI crawlers), `cost_model: non-commercial-only`, `status: needs-human`. No search page, notice
or sample was fetched; there is no fixture.

## Legal routes

- A written license or feed from MNA (`admin@mnpublicnotice.com`) for commercial reuse.
- The public bodies themselves: the same bid ads appear on agency bid pages (evaluated as county, city and
  district sources) and, for bodies that advertise statewide, in the free `state-register`.
