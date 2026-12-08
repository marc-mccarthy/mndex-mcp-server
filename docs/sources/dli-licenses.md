# DLI Licenses, Registrations and Certificates

Created: 2026-12-06 · Last updated: 2026-12-07

The Minnesota Department of Labor and Industry's nightly export of every license, registration and
certificate it issues: residential contractors and remodelers, electrical, plumbing, boiler, elevator, high
pressure piping, building officials, construction contractor registrations, bonds and more. Landing page:
<https://www.dli.mn.gov/license-and-registration-lookup>. Registry entry: `dli-licenses`.

## Terms

- [DLI disclaimer](https://www.dli.mn.gov/about-department/about-dli/disclaimer): "All of the information and
  documents on the DLI website are in the public domain. ... If you link to DLI's site, we request that you do
  not pull text from the DLI's site or its publications without proper source attribution."
- robots.txt: `www.dli.mn.gov/robots.txt` is the stock Drupal file (only admin, search and user paths
  disallowed); `secure.doli.state.mn.us/robots.txt` returns an HTML error page, so no rules for the data host.

Result: `automation_allowed: yes`; attribute DLI in every tool answer.

## Files

Base: `https://secure.doli.state.mn.us/ccld/data/`. Rebuilt nightly (all files `Last-Modified` 2026-12-05
about 10:32 GMT); ETag and Last-Modified are served, so conditional GETs work.

| File                                                   | Bytes      | Rows    |
| ------------------------------------------------------ | ---------- | ------- |
| `MNDLILicRegCertExport.zip` (all below in one zip)     | 11,205,127 |         |
| `MNDLILicRegCertExport_Boiler.csv`                     | 6,283,695  | 35,119  |
| `MNDLILicRegCertExport_Building_Officials.csv`         | 228,452    | 1,116   |
| `MNDLILicRegCertExport_Contractor_Registrations.csv`   | 4,548,691  | 21,925  |
| `MNDLILicRegCertExport_Continuing_Education.csv`       | 194,787    | 1,004   |
| `MNDLILicRegCertExport_Electrical.csv`                 | 22,190,677 | 110,537 |
| `MNDLILicRegCertExport_Elevator.csv`                   | 397,010    | 1,953   |
| `MNDLILicRegCertExport_High_Pressure_Piping.csv`       | 1,559,745  | 7,544   |
| `MNDLILicRegCertExport_Manufactured_Structures.csv`    | 54,369     | 241     |
| `MNDLILicRegCertExport_Mechanical_Contractor_Bond.csv` | 1,197,860  | 5,407   |
| `MNDLILicRegCertExport_Plumbing.csv`                   | 7,079,012  | 37,166  |
| `MNDLILicRegCertExport_Residential_Contractors.csv`    | 12,266,537 | 59,529  |
| `MNDLILicRegCertExport_Water_Conditioning.csv`         | 233,720    | 1,077   |

Total 282,618 rows (60,528 business, 222,090 personal). Ingest the per-trade CSVs: they need no zip reader,
and the largest (22 MB) streams through a Worker within its memory.

No public search API was found: `https://ims.dli.mn.gov/` (the iMS licensing system) redirects to
`/ims/Account/Login`.

## Fields

Every file has the same header; all values are quoted strings.

| Field                 | Meaning                                                                                 |
| --------------------- | --------------------------------------------------------------------------------------- |
| `Bus_Pers`            | `Business` or `Personal`                                                                |
| `License_Type`        | Program, e.g. `Residential Contractors`, `Electrical`, `Plumbing`                       |
| `License_Subtype`     | e.g. `Residential Building Contractor`, `Class A Master Electrician`, `Master Plumber`  |
| `Name`, `DBA_Name`    | Holder name as published (uppercase for most)                                           |
| `Addr1`, `Addr2`, `City`, `St`, `Zip` | Holder address as published                                             |
| `Phone_No`, `Email_Address` | As published, often empty                                                         |
| `Lic_Number`          | License number, prefix by subtype (`BC` building contractor, `QB` qualifying builder, `IR` registration, `AM`/`EA` electrical, `RE` registered electrician, ...) |
| `Status`              | `Issued`/`ISSUED`/`LICENSED`, `Expired`/`EXPIRED`, `Voluntary Termination`, `REVOKED`/`Revoked`, `SUSPENDED`, `Withdrawn`, `Denied`, `Denied- Duplicate` |
| `Orig_Date`, `Exp_Date` | `MM/DD/YYYY`                                                                          |
| `Enforcement_Action`  | `0` or `1` (an enforcement action is on record)                                         |
| `Renewal_in_Progress` | `Yes` or empty                                                                          |

ID scheme: `Lic_Number` is unique within the export and is the key; it is the join key to permits that cite a
contractor license.

## Quirks

- Status casing varies by program; normalize to lowercase `issued`, `expired`, `terminated`, `revoked`,
  `suspended` (`LICENSED` → `issued`). `Withdrawn` (64 rows on 2026-12-07, in six files) ends at the holder's
  request, so it is `terminated`; `Denied` (44) and `Denied- Duplicate` (1) are the state refusing the license, so
  they are `revoked`. `status_raw` keeps the published value. The `status` CHECK allows no `other`, so a status
  not in this list, an unknown `Bus_Pers` or flag, a date that is not `MM/DD/YYYY` or a row without `Lic_Number`
  skips that row and counts it in `rows_skipped`; a stored license whose row is skipped but still has its
  `Lic_Number` is marked seen for the pass, so it is never reported removed.
- `City` may carry trailing spaces; addresses mix cases.
- A few fields contain doubled quotes (`""`, standard CSV escaping; 4 rows on 2026-12-05), so parse with a real
  CSV parser, not by splitting on `"`.
- No column links a qualifying person (`QB`, `QR`) to the company license they qualify; only name matches.
- Personal rows publish home addresses; store as published (HARD RULE 6).
- No modified-since: refresh in full nightly, skip a file whose ETag is unchanged, and mark rows missing from a
  full pass `removed_at`.
