# Minnesota Licensing Boards

Created: 2026-12-07 · Last updated: 2026-12-07

The Minnesota health licensing boards (Nursing, Medical Practice, Dentistry, Social Work, Pharmacy and others) and
the AELSLAGID board (architects, engineers, land surveyors, landscape architects, geoscientists, interior designers)
each keep a public licensee lookup, as Minn. Stat. 214.071 requires of the health boards. Registry entry:
`mn-licensing-boards`.

Result: `cost_model: paid`, `automation_allowed: unclear`, `status: needs-human`. MNdex's free version cannot use
it yet.

## Licensee lists

Read from search engine excerpts, because the pages themselves answer automated clients with a captcha:

| Board | List | Price |
| ----- | ---- | ----- |
| [Medical Practice](https://mn.gov/boards/medical-practice/consumers/data) | "The Board provides the following public data on licensed individuals as a mailing list with a service fee." | Service fee, amount not read |
| [Nursing](https://mn.gov/boards/nursing/about-us/general-information/lists-data-requests.jsp) | Data Request service: pre-built files of licensees by license category, or ad hoc files | Paid by credit card, amount not read |
| Dentistry | Excel file of "names, license numbers, expiration dates and public contact information of currently active licensees", one list per licensure area | $5 per request |
| [AELSLAGID](https://mn.gov/aelslagid/roster.html) | "Find a Licensee" roster page; whether it offers a file was not readable | Unknown |

Medical Practice's [licensure statistics](https://mn.gov/boards/medical-practice/consumers/data/stats) give
30,518 physicians and surgeons.

## Lookups

- Health boards: one lookup per board on mn.gov (for example
  `https://mn.gov/boards/social-work/public/verifyalicense.jsp`, search by name, license number, type, city or
  county) and each board's Online Services app on `<board>.hlb.state.mn.us` (Nursing: `https://mbn.hlb.state.mn.us/`).
- Medical Practice also links AIM DocFinder (`docfinder.docboard.org`), a third-party host; its terms were not found.
- AELSLAGID: `https://mn.gov/aelslagid/license-lookup/`.

## What discovery fetched

On 2026-12-07, `pnpm capture` on the AELSLAGID roster, the Social Work lookup and Nursing's Online Services each
recorded only a ShieldSquare (Radware) challenge: `validate.perfdrive.com`, `cas.avalon.perfdrive.com/jsdata` and
hCaptcha assets. A plain fetch of the AELSLAGID lookup got a 302 to the same challenge. Discovery does not solve or
bypass captchas, so no licensee data was read, and there is no sample or fixture. The captures are in
`captures/aelslagid-licenses/`, `captures/bosw-licenses/` and `captures/nursing-licenses/` (left uncommitted: they
hold only the challenge).

## Terms

No bot, scraping or reuse clause was found for the mn.gov board sites (the pages were not readable). Board licensee
data is public under Minn. Stat. 214.071 and the Data Practices Act, but the only bulk routes found are the paid
lists above.

## Owner's route

Order the lists that matter most (Dentistry is $5 per license type; ask Medical Practice and Nursing for their fees
and whether a recurring order is possible), or ask MNIT or the boards whether MNdex can be allowlisted past the
challenge for the public lookups.
