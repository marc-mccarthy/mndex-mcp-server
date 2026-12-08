# BS&A Online

Created: 2026-12-06 · Last updated: 2026-12-06

BS&A Software hosts building department, assessing and special-assessment records for local governments at
`bsaonline.com`, one municipality per `uid`. The City of Plymouth (`uid=2691`) uses it for all permit records:
the city's "My Property Info" and "Online Permits" links both go there, and the city site has no permit report
or open-data layer. Registry entry: `bsa-online`, status `needs-human`.

Other BS&A permit cities found so far: Lakeville (`uid=3059`; its site posts only monthly totals,
`lakeville-permits`) and Coon Rapids (`uid=3100`; its [Building Inspections](https://www.coonrapidsmn.gov/595/Building-Inspections)
page links only "apply for a permit online" in BS&A, and the city site has no permit report).

## Terms

[BS&A Online Terms of Use](https://bsaonline.com/TermsOfUse/BsaoTermsOfUse), shown as a banner on every page
("By continuing to use this website you agree to the BS&A Online Terms of Use."):

- "Prohibition Against the Use of Bots, Scraping, Automated Scripting and any Similar Automated Methods. BS&A
  Software expressly prohibits the use of any software, including scripts, bots, automated processes, devices
  or any processes (including but not limited to crawlers, browser plug-ins and add-ons, or any other
  technological or manual methods) to scrape data, content, products or services made available by or through
  bsaonline.com."
- "Use of this service for commercial benefit, either monetary or informational, is prohibited except as
  follows: ... In all other cases commercial use of this service without the express written consent of BS&A
  Software is absolutely prohibited."
- "Linking to information provided through this service for purposes commercial or otherwise is prohibited
  without the prior written consent of BS&A Software."

`bsaonline.com/robots.txt`: `User-agent: *` with `Content-Signal: search=yes,ai-train=no,use=reference` and
`Allow: /`, then `Disallow: /` for AI crawlers (Amazonbot, Applebot-Extended, Bytespider, CCBot, ClaudeBot,
Diffbot, Google-Extended, GPTBot, omgili and others).

Result: `automation_allowed: no`, `status: needs-human` (HARD RULE 2). Fetched only the robots.txt, the
Plymouth home page (to find the terms) and the terms page; no capture, sample or fixture.

## Endpoints (recorded, never fetched)

| Endpoint | Use |
| -------- | --- |
| `GET https://bsaonline.com/Home/MunicipalityHome?uid=<uid>` | Municipality home: search by address, name or parcel number |
| `GET https://bsaonline.com/SiteSearch/BuildingDepartmentRecordSearch` | Building department (permit) record search |
| `GET https://bsaonline.com/SiteSearch/AdvancedRecordSearch` | Detailed record search across departments |
| `GET https://bsaonline.com/SiteSearch/SpecialAssessmentRecordSearch` | Special assessment search |

## Legal routes

- Written consent or a data license from BS&A Software for commercial use.
- A permit export straight from the city (CSV or a monthly issued-permits report like Bloomington's or
  Brooklyn Park's), which would not touch bsaonline.com. Plymouth Building Inspection: 763-509-5430,
  inspections@plymouthmn.gov.
