# Minnesota Legislature Combined Meeting Calendar

Created: 2026-12-07 · Last updated: 2026-12-10

The Legislative Reference Library's combined calendar (`https://www.leg.mn.gov/cal`) lists every House, Senate
and joint committee meeting and floor session for a day, with each meeting's room, chair, agenda and bills.
Registry entry: `leg-schedule`.

## Terms

- `leg.mn.gov/robots.txt`: group `User-agent:*` disallows comment forms, search pages, RSS folders, member and
  archive paths; nothing under `/cal`, `/cal_details` or `/calendarday`. No crawl delay.
- No terms of use, copyright or disclaimer page: `/disclaimer`, `senate.mn/disclaimer` and the House's old
  `disclaimer.asp` all answer 404 or redirect home, and the sitemap names none. The footer links only the
  accessibility page. Calendars are public government data (Minn. Stat. ch. 13) and the Open Meeting Law's
  notices; no fee, key or bot check.

Result: `automation_allowed: unclear` (no terms at all), `cost_model: free`, `status: verified`.

## Endpoints

| Endpoint | Use |
| -------- | --- |
| `GET /calendarday` (redirects from `/calendarday.aspx`) | Today's meetings |
| `GET /cal?d1=<M/D/YYYY>` | One day's meetings: one `div.cal_item` per meeting, id `h_<n>` (House), `s_<n>` (Senate) or other prefixes for joint bodies, with chamber, committee and the time divider before it |
| `GET /cal?d1=<M/D/YYYY>&d2=<M/D/YYYY>` | A date range; returned 16 meetings for 3/16–3/20/2026 while `d1=3/17/2026` alone returned 28, so read one day per request |
| `GET /cal?type=all`, `/cal.aspx?type=week` | Every upcoming meeting; the next seven days |
| `GET /cal_details?id=<item id>&type=day&d1=<M/D/YYYY>&d2=&format=&guid=` | One meeting's details, an HTML fragment (the page loads it by script; `guid` may be empty) |
| `GET /cal?type=single&mtgid=<item id>&d1=<M/D/YYYY>` | Permalink for one meeting |

The House (`house.leg.state.mn.us/Schedules/`) and Senate (`senate.mn/schedule/`) publish their own schedules;
the combined calendar covers both.

## Fields

From the day page and `cal_details`:

| Field | Type | Notes |
| ----- | ---- | ----- |
| `id` | text | `h_39455`, `s_19748`; unique per chamber |
| `date`, `time` | date, text | day from `d1`, time from the divider (`8:30 AM`), or "Upon adjournment" style text |
| `chamber` | text | House, Senate, joint |
| `committee` | text | `h3` in the card header, linked to the committee home page |
| `location` | text | `Location: Capitol G3` (House, Senate); joint commissions write `Room: G-3 State Capitol` (`samples/leg-schedule/cal-details-c_2347.html`) |
| `chair` | text | `Chair: Rep. Dave Pinto` |
| `agenda` | text | free text with bill numbers, authors and presenters, under an `<h4>Agenda:</h4>` heading, or a bold `Agenda:` on a joint commission |
| `bills` | list | bill number, author, title, linked to the House, Senate and Revisor bill pages |
| `media` | url | `lrl.mn.gov/media/file?mtgid=<n>` audio and video |

## Volume and quirks

- 28 meetings on 3/17/2026, none on 12/7/2026 (interim). About 2,000 meetings a year, most from January to May.
- Agendas change up to the meeting, so a stored meeting is re-read until its date passes.
- Bill numbers join the meeting to bill status pages; the session is in the bill links (`ls_year=94`,
  `session_year=2025`), which name the two-year Legislature by its first year even for a 2026 hearing, so
  `mndex_bill_hearings` takes either year and finds bills stored under either year of that Legislature.
- A canceled meeting stays on its day with `<span class='text-danger'>Canceled</span>` in the card header. The
  first cards of a day can come before any time divider; their time is in the detail header's `<b>` only.

## Ingestion

`src/ingest/leg-schedule.ts` reads today through 14 days ahead once a day: each day page, then each meeting's
`cal_details`. A meeting that is canceled or gone from its day gets `removed_at`; a changed meeting has its
meeting_bills replaced. The cursor is the next day to read when a tick's budget runs out.
