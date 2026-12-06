# QuestCDN Plan Rooms

Created: 2026-12-06 · Last updated: 2026-12-06

QuestCDN (Hubexo US, Inc.) hosts online plan rooms for construction bids. The Office of State Procurement's
Construction Virtual Plan Room is one
(`https://qcpi.questcdn.com/cdn/posting/?projType=all&provider=6506969&group=6506969&yr=3`), and many Minnesota
cities, counties and school districts post their construction bids there too. Registry entry: `questcdn`.

## Terms

[Hubexo US Website Terms of Use](https://home.questcdn.com/wp-content/uploads/2025/09/termsOfuse.pdf) (last
modified March 21, 2025; they cover www.questcdn.com), Prohibited Uses: "you agree not to: ... Use any robot,
spider, or other automatic device, process, or other unauthorized means to access or scrape the Website for any
purpose, including monitoring or copying any of the material on the Website." Intellectual Property Rights: "You
must not reproduce, distribute, modify, create derivative works of, publicly display, publicly perform, republish,
download, store, or transmit any of the material on our Website", except for personal use.

`www.questcdn.com/robots.txt` (qcpi.questcdn.com redirects there): `User-agent: *` / `Disallow: /quest/`,
`Disallow: /questcdn/`, `Disallow: /`.

Result: `automation_allowed: no`, `status: needs-human` (HARD RULE 2). Discovery fetched only robots.txt, the home
page and the terms PDF to read the terms. One posting page loaded once by accident on 2026-12-06, when a
browser opened `www.edinamn.gov/bids.aspx` and the city site sent it to QuestCDN group 7223; nothing from it was
saved. No other posting page was fetched or captured.

## Legal routes

- A data license or feed from Hubexo (owner of QuestCDN, BuildCentral and Construction Monitor).
- The agencies themselves: public owners usually also advertise a construction bid in their official newspaper
  and on their own website (the exact legal requirement was not checked). Agency bid pages are evaluated one by
  one as county and city sources.

## Known plan rooms

| Owner                          | Plan room URL                                                                                   |
| ------------------------------ | ----------------------------------------------------------------------------------------------- |
| Office of State Procurement    | `https://qcpi.questcdn.com/cdn/posting/?projType=all&provider=6506969&group=6506969&yr=3`        |
| Dakota County (transportation) | `https://qcpi.questcdn.com/cdn/posting/?group=7956508&provider=7956508&projType=all`            |
| Dakota County (facilities)     | `https://qcpi.questcdn.com/cdn/posting/?group=6261&provider=6261`                               |
| Anoka County (highway)         | `https://qcpi.questcdn.com/cdn/posting/?projType=all&provider=6091&group=6091`                  |
| City of Brooklyn Park          | `https://qcpi.questcdn.com/cdn/posting/?group=7073&provider=7073&yr=1`                          |
| City of Plymouth               | `https://qap.questcdn.com/qap/projects/prj_browse/ipp_browse_grid.html?projType=all&provider=7545&group=7545` |
| City of Burnsville             | `https://qcpi.questcdn.com/cdn/posting/?projType=all&provider=7093&group=7093`                  |
| City of Eagan                  | `https://qap.questcdn.com/qap/projects/prj_browse/ipp_browse_grid.html?projType=all&provider=7193&group=7193` |
| City of St. Cloud              | `http://qap.questcdn.com/qap/projects/prj_browse/ipp_prj_browse.html?group=7707&provider=7707`   |
| City of Coon Rapids            | `https://qap.questcdn.com/qap/projects/prj_browse/ipp_browse_grid.html?projType=&group=7163&provider=7163` |
| City of Eden Prairie           | `https://qap.questcdn.com/qap/projects/prj_browse/ipp_browse_grid.html?projType=all&provider=5167361&group=1081` |
| City of Edina                  | `https://qcpi.questcdn.com/cdn/posting/?projType=&group=7223&provider=7223`                     |
| City of Mankato                | `https://qcpi.questcdn.com/cdn/posting/?projType=&group=7383&provider=7383`                     |

Discovery adds an owner here when a county, city or district bid page points to QuestCDN.
