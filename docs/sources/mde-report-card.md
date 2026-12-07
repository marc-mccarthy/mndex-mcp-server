# MDE Minnesota Report Card and Data Reports

Created: 2026-12-07 · Last updated: 2026-12-07

The Minnesota Department of Education (MDE) publishes school and district results (enrollment, test scores,
graduation, attendance, staff) on the Minnesota Report Card (`rc.education.mn.gov`) and as downloadable files under
Data Reports and Analytics (`public.education.mn.gov/MDEAnalytics`). Registry entry: `mde-report-card`.

Result: `status: needs-human`, `automation_allowed: unclear`, `cost_model: free` (no fee seen), not built.

## What was found (2026-12-07)

- `https://rc.education.mn.gov/` and `https://education.mn.gov/MDE/Data/` answer a script with a "Radware Page"
  bot challenge (Radware Bot Manager: `validate.perfdrive.com`, `cas.avalon.perfdrive.com/jsdata`, hCaptcha), not the
  site. `pnpm capture` in headless Chrome recorded only the challenge's requests
  (`captures/mde-report-card/endpoints.json`) and one script hint, `https://rc.education.mn.gov/api/embed/error-page/`.
  Solving or getting around a captcha is out of bounds, so no Report Card API or file was reached.
- `https://public.education.mn.gov/MDEAnalytics/DataTopic.jsp?TOPICID=2` (Data Reports and Analytics, enrollment)
  timed out on connect (`curl: (28) Failed to connect to public.education.mn.gov port 443 after 75199 ms`).
- No terms of use, data license or robots.txt could be read for these hosts for the same reasons. No fee is known:
  MDE's published reports are free to download in a browser.

## Better route

- The owner downloads the yearly enrollment, assessment and graduation files from Data Reports and Analytics by hand,
  or asks MDE's Data Analytics staff for a stable file URL or an allowlisted
  route for automated download, and reads the terms those files carry.
- Federal route with no captcha: the NCES Common Core of Data publishes Minnesota school enrollment by grade and
  demographics each year, joined to MDE schools by `fed_schnum` in `mde-schools`. Evaluated as its own source.

## Join keys

District type and number, school number (`formid` in `mde-schools`), NCES school id.
