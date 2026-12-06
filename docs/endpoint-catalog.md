# Endpoint Catalog

Created: 2026-10-31 · Last updated: 2026-12-03

Every OurFamilyWizard endpoint this repo knows of, what it does to the record, where the knowledge
comes from, and which tool covers it. `src/endpoints.ts` is the code side: only endpoints listed
there with a class can be called at all.

Methods come from OFW's public web-app code, captured by the owner on 2026-11-03 (main bundle
`main-CMYirji4` plus 214 chunks, 255 request definitions). Request bodies, query parameters, paging
and response shapes come only from the HAR captures (`docs/har-capture.md`).

In the Tool column, `not built` means no tool covers the row yet. Reads are added one area at a time,
each after its capture exists (phases 20 and on in `docs/plans/mock-ofw.md`); writes too, and each
area's switch decides whether they run (D090 in `docs/decisions.md`). A write the app code names but
no capture holds is listed as `not built: needs owner capture`. Under R8 (D114) no row is "won't build":
`not built: to build (D114)` has its evidence, `not built: needs capture (D114)` still needs it,
`not built: needs capture; once captured, built gate-closed (owner's rule 4)` sends to, pays, approves or decides for someone;
`not built: to build, gate-closed (...)` is a money, sign-in or session path: built, then refused live until its gate opens
(`docs/decisions.md`, rules 1, 4 and 6).

## Legend

**Class** (as in `src/endpoints.ts`):

- `read`: changes nothing.
- `read-gated`: may stamp a co-parent-visible time depending on the item; the calling tool decides: one message
  and its reply chain (`markReadVerdict`), and the journal list and one journal entry (by the entry's author and history).
- `stamps-view`: records your own visit. Allowed: each section's Last Viewed POST in "Last Viewed panel" below,
  through its own area at `read` or higher (D109); and the two Info Bank detail reads (treated so, D077) and the 16 Info
  Bank pages, through `OFW_INFOBANK` at `read` or higher. The Last Viewed POSTs and the Info Bank reads record only your
  own visit, which the owner accepts, so they need no gate (`docs/decisions.md`, rule 3). Any other `stamps-view`
  endpoint is not in `src/endpoints.ts` and is always refused.
- `updates-last-seen`: treated as updating the co-parent-visible last-seen status (unverified); allowed only through
  `OFW_ACCOUNT=read`, and only while `OFW_ALLOW_TRACE=on`.
- `report-request`: asks OFW to build a report it leaves in your own Notifications folder, sent to nobody. Allowed through
  its own area at `read` or higher with no trace gate: the owner runs every report at its area's read level
  (`docs/decisions.md`, rule 3). Each tool still asks first (`confirmToken`).
- `write-private`: changes what only you see; refused unless the endpoint's area is `private` or `shared`.
- `write-shared`: changes what the co-parent sees; refused unless the endpoint's area is `shared`. Three
  rows let one private body through at `private`: `POST /pub/v3/messages` with `draft: true`, `POST` and
  `PUT /pub/v3/events` with `publicFlag: false`, and `POST /pub/v3/myfiles/multipart` with one
  `shareClass=PRIVATE` (`privateBody` in `src/endpoints.ts`).
- `write`: a write not built yet; it gets `write-private` or `write-shared` when it is built.

Each endpoint in `src/endpoints.ts` also names an **area** (`calendar`, `messages`, `journal`,
`expenses`, `calls`, `infobank`, `account`, or `always` for `GET /pub/v2/profiles`, which `ofw_healthcheck` probes).
A request is refused while its area switch (`OFW_<AREA>`) is `off`. A row with a **gate**
(`OFW_ALLOW_TRACE`, `OFW_ALLOW_SIGNIN`) is also refused while that gate is not
`on` (`docs/write-gates.md`, "The owner's gates"). `POST /pub/v3/messages` is a draft save or a send
depending on its body: `draft: true` needs `OFW_MESSAGES=private`, any other body needs `OFW_MESSAGES=shared`.
- `read?`: a GET whose side effects are not settled. It stays uncallable until a HAR or help-center
  evidence settles it.

**Evidence:** `upstream` (called by ported ofw-mcp code, some verified live by upstream), `app` (the
app code names the path and method), `har` (seen in an owner capture in `har-results/`).

## How OFW records views

OFW's help center: "Every feature in an OurFamilyWizard parent account tracks the last time it was
viewed by family members", shown in each section's View History
([source](https://www.ourfamilywizard.com/knowledge-center/tips-tricks/practitioners-mobile/client-view-mode)).

The app code shows the mechanism: when a section page loads, the app sends
`POST /pub/v1/sectionViews/{SECTION}` (`JOURNALS`, `MESSAGES`, `INFOBANK`, others) and gets the
section's view history back as `views`. That POST, not the section's GET reads, is what most likely
records the view. This is an inference from the code, not a live observation. Consequences:

- Seen in the owner's Calls capture (2026-11-14): loading the Calls page sent
  `POST /pub/v1/sectionViews/CALLS` twice and got `{title, views[]}` back. The call reads beside
  it were plain GETs, and opening a call's details sent no write.
- `POST /pub/v1/sectionViews/{section}` is `stamps-view`: the only way to read View History, and it
  records your own view, which the owner accepts, so its area alone opens it: `ofw_get_view_history` sends it for the
  sections in "Last Viewed panel" below; every other section stays refused.
- The section GETs below are treated as `read` on that basis. Item-level "First Viewed" stamps on
  messages remain `read-gated`.

Help-center findings (public articles under `support.ourfamilywizard.com/hc/en-us/articles/`, read as
search excerpts on 2026-11-10; the number is the article id):

- Journal entries a co-parent shared: viewing the list records "First Previewed", opening one records
  "First Viewed" (26331021104269). The journal list and one entry are `read-gated` for that reason: while
  `OFW_ALLOW_TRACE` is off, the tools list only your own entries and open only an entry you wrote or already opened.
- Received message bodies record "First Viewed" on first open (25983066322701); sent messages never do
  (34715817360909).
- Every page shows the co-parent a per-section "Last Viewed" (26333730346381); the app writes it with
  `POST /pub/v1/sectionViews/{section}`. Whether plain GETs also update it is unknown and cannot be read
  from a HAR.
- Sign-In History shows every family member's last sign-in time (26333916016653). Each OFW sign-in, a
  token login included, is likely visible there; whether a token login counts is unknown.
- ToneMeter and Writing Assistant use is private (36582029121677, 36058984807053).
- No endpoint is in this catalog yet for: message search; InfoBank Health, Family
  Vitals and Sizes; billing and subscription status; OFWpay history; the calendar change report;
  professional-access status. Each needs a capture.

## Last Viewed panel

One bodiless POST per section, no query, as the web app sends it. The answer is `{ title, views[] }`, one row per
account member with `user` and `lastViewedDate` (null: never viewed), and the caller's own row already holds the view
the request records, at the request's second (every capture). A `lastViewedDate` more than a day back lacks the
`yesterdayTodayTomorrow` keys (D112). Each section opens at its own area's `read`: `CALENDAR`
calendar, `CALLS` calls, `DASHBOARD` notifications (the Home page), `EXPENSES` expenses, `INFOBANK` files (sent by the
My Files page), `JOURNALS` journal, `MESSAGES` messages, `MY_PROFILE` profile (D109).

| Method | Path                                   | Class               | Evidence | Tool                                                          |
| ------ | -------------------------------------- | ------------------- | -------- | ------------------------------------------------------------- |
| POST   | `/pub/v1/sectionViews/CALENDAR`, `/CALLS`, `/DASHBOARD`, `/EXPENSES`, `/INFOBANK`, `/JOURNALS`, `/MESSAGES`, `/MY_PROFILE` | `stamps-view` | app, har (`CALLS`, `CALENDAR` in owner captures; all eight in discovery runs 6 and 7) | `ofw_get_view_history`: records your own view of the section, which the other parent sees in the panel; no gate beyond the section's area (owner rule 3). Every mock route is `captured` with its shape file (D112). Needs capture (D114): `NOTIFICATIONS` and `SECURITY`, in the enum only and never seen sent |

## Account and profile

| Method | Path                                   | Class               | Evidence | Tool                                                          |
| ------ | -------------------------------------- | ------------------- | -------- | ------------------------------------------------------------- |
| GET    | `/pub/v2/profiles`                     | `read`              | upstream, app, har | `ofw_get_profile`, `ofw_healthcheck`                |
| GET    | `/pub/v1/profiles`                     | `read`              | app, har | `ofw_get_profile` with `includeAccount: true`: `account`, with the account holder's own `userId`, `familyId` and `familyMembers[]`, which v2 lacks (D105); also area `calendar`, for the owner's `userId` that `ofw_get_event` compares with the event history, and area `journal`, for the owner's `userId` that the journal list filters by and `ofw_get_journal_entry` compares with the entry history while `OFW_ALLOW_TRACE` is off |
| GET    | `/pub/v1/users/useraccountstatus`      | `updates-last-seen` | upstream, app, har | `ofw_get_notifications` (only with `OFW_ACCOUNT=read`, gate-closed until `OFW_ALLOW_TRACE=on`); returns one field, `userAccountStatus`; whether it updates last-seen is not shown by any capture |
| GET    | `/pub/v1/users/user-management-data`   | `read`              | app, har | `ofw_list_account_users`: `children`, `thirdParties` and `professionals`, each row with its user, email, phone, display type and status (D105) |
| GET    | `/pub/v1/users/phone-country-code-options` | `read`          | har      | `ofw_get_profile` with `includePhoneCountryCodes: true`: `phoneCountryCodes`, rows of `label` and `value` (D105) |
| GET    | `/pub/v1/users/coparent-invite-properties` | `read`          | har      | `ofw_get_profile` with `includeCoparentInvite: true`: `coparentInvite`, two booleans, `canShareInvite` and `canAddEmail`; it sends no invitation (D105) |
| GET    | `/pub/v1/preferences/banners?group=dashboard&browserLocale=en_US` | `read` | app, har | `ofw_list_dashboard_banners`: every capture an empty array, so no row shape is known (D105) |
| GET    | `/pub/v1/users/user-management-report` | `read`              | app, har | `ofw_get_user_management_report`: a PDF, asked for with `Accept: application/pdf` as captured; text when the extractor reads it, else the PDF (D106). Mock route `captured` with a binary shape file: `application/pdf`, a `.pdf` attachment, `%PDF-` (D111) |
| POST   | `/pub/v1/familymembers`                | `write`             | app      | not built                                                            |
| PUT    | `/pub/v1/users/addresses`              | `write`             | app      | not built: needs owner capture                                       |
| PATCH  | `/pub/v1/users/phone-country-code-options` | `write`         | app      | not built: needs owner capture                                       |
| POST   | `/pub/v1/users/user-management-data`   | `write`             | app      | not built: needs owner capture                                       |
| POST   | `/pub/v1/users/user-management-report` | `write`             | app      | not built: needs owner capture                                       |
| PATCH  | `/pub/v1/users/{id}/{id}`              | `write`             | app      | not built: needs capture; once captured, built gate-closed (owner's rule 4) |
| POST   | `/pub/v1/users/coparent/verifyEmailToken` | `write`          | app      | not built: needs capture; once captured, built gate-closed (owner's rule 4) |
| PATCH  | `/pub/v2/users/synced-email-address`   | `write`             | app      | not built: needs owner capture                                       |
| PUT    | `/pub/v1/preferences/banners`          | `write`             | app      | not built: needs owner capture                                       |
| PUT    | `/pub/v1/preferences/sample-family-banner/dismissed` | `write` | app      | not built: needs owner capture                                       |
| GET    | `/pub/v1/addresses/countries`          | `read`              | app, har | `ofw_get_profile` with `includeCountries: true`: `countries`, rows of `id` and `displayValue` for the address form (fourth discovery run). Mock route `captured` |
| GET    | `/pub/v1/addresses/provinces/US`       | `read`              | app, har | `ofw_get_profile` with `includeProvinces: true`: `provinces`, `{ country, names }`, the state names the address form offers. The path ends in a country code, by default the first profile address's; only `US` was captured (discovery runs 6 and 7), so only that literal row is allowlisted and any other country is refused with `PROVINCES_NOT_CAPTURED` before any option is read (D112) |
| GET    | `/pub/v1/addresses/timezones/{id}`     | `read?`             | app      | not built: needs owner step capture; the discovery run had no id to send and sent none (D108) |
| PATCH  | `/pub/v1/addresses/timezones/{id}`     | `write`             | app      | not built: needs owner capture                                       |
| GET    | `/pub/v1/integrations/{id}/status`     | `read?`             | app      | not built: needs owner step capture; the discovery run had no id to send and sent none (D108) |
| GET    | `/ofw/myaccount/loginhstry.form`       | `read` (HTML page)  | app, har (saved page, 47) | `ofw_get_signin_history` (`OFW_ACCOUNT=read`, D093): parses the one Name / Sign-In Time table. Sent with the Bearer token like every request; whether OFW serves the page to it is not known until the first live call, and a redirect, a 401, a 429 or a page without that table fails closed with nothing retried. No capture shows a view time for this page. `detail: true` adds the popup's rows (next row) |
| GET    | `/ofw/myaccount/popup/signinhist/{id}.form` | `read` | har (catalog run, `signin-popup`; saved page 47 links it) | `ofw_get_signin_history` with `detail: true` (`OFW_ACCOUNT=read`): reads your userId from `GET /pub/v1/profiles`, then parses the popup's one Sign-In Time / IP Address table (`signinTbl`), newest first, cut to `detailMax` (default 100). The page offers the popup for every family member, but it was captured for the account holder's own id only, so the tool asks for that id alone. An HTML page sent with the bearer token only (`requestPage`); a redirect, a 401, a 429 or a page without that table fails closed with nothing retried. Mock route `inferred`: an HTML page has no JSON shape |
| GET    | `/pub/v1/professional/link-to-pro-modal`, `/lookup/countrycodes`, `/lookup/referrals` | `read` | har (fourth discovery run, owner session) | `ofw_get_professional_access`: `linkToProModal` (`showModal`), `countryCodes` and `referrals` (rows of `id` and `displayValue`). Mock routes `captured` |
| GET    | `/pub/v2/professional/families` | `read` | har (fourth discovery run) | `ofw_get_professional_access`: `families`, passed through; every capture was an empty list, so no row shape is known. Mock route `captured` |
| GET    | `/pub/v1/landing` | `read` | har (discovery, owner session, step 51) | `ofw_get_dashboard_summary`: the Home page counts `upcomingEvents`, `unreadMessages`, `outstandingExpenses`, `pendingRequestCount`, `missedCalls`; opens nothing. Mock route `captured` |
| GET    | `/pub/v1/render-flag/all` | `read` | har (discovery, owner session) | `ofw_list_render_flags`: the app's display flags, a name per onboarding prompt, each a boolean; sets none. Mock route `captured` |
| GET | `/pub/v1/users/payments` | `read` | har (discovery run 16, owner session) | `ofw_get_billing` section `payments`: the card on file (type, last four digits, expiry) and billing address. Mock route `captured` |
| GET | `/pub/v1/users/payments/{id}` | `read` | har (owner session) | `ofw_get_billing` section `payment` with `paymentId` from the history: status, card, amounts, order. Mock route `captured` |
| GET | `/pub/v1/users/payments/history` | `read` | har (owner session) | `ofw_get_billing` section `payments`: the subscription payment history, each row with its `paymentId`. Mock route `captured` |
| GET    | `/pub/v1/subscriptions` | `read?` | har (discovery run 16) | not built: needs capture: answered 404 with no body |
| GET | `/pub/v1/subscriptions/{id}` | `read` | har (discovery run 16, owner session) | `ofw_get_billing` section `subscription`; the id is always your own userId, read from `GET /pub/v1/profiles` first. Mock route `captured` |
| GET | `/pub/v1/subscriptions/{id}/detail` | `read` | har (discovery run 16, owner session) | `ofw_get_billing` section `subscription`: `detail`, with the card type and last four digits and the services. Mock route `captured` |
| GET | `/pub/v1/subscriptions/billing` | `read` | har (discovery run 16, owner session) | `ofw_get_billing` section `billing` (default). Mock route `captured` |
| GET | `/pub/v1/subscriptions/coupons` | `read` | har (discovery run 16, owner session) | `ofw_get_billing` section `offers`, sent with `status=available` as captured; every capture an empty list. Mock route `captured` |
| GET | `/pub/v1/subscriptions/features` | `read` | har (discovery run 16, owner session) | `ofw_get_billing` section `features`. Mock route `captured` |
| GET | `/pub/v1/subscriptions/upgrades` | `read` | har (discovery run 16, owner session) | `ofw_get_billing` section `offers`. Mock route `captured` |
| GET | `/pub/v1/subscriptions/renewals` | `read` | har (discovery run 16) | `ofw_get_billing` section `offers`. Mock route `captured` |
| GET | `/pub/v1/subscriptions/web-renewal-eligibility` | `read` | har (discovery run 16) | `ofw_get_billing` section `offers`. Mock route `captured` |
| GET    | `/pub/v2/subscriptions` | `read?` | har (discovery run 16) | not built: needs capture: answered 404 with no body |
| GET | `/pub/v2/subscriptions/services` | `read` | har (discovery run 16) | `ofw_get_billing` section `services`. Mock route `captured` |
| GET | `/pub/v1/professional/subscriptions` | `read` | har (discovery run 16) | `ofw_get_billing` section `professional`; every capture an empty list. Mock route `captured` |
| GET | `/pub/v1/pricingGroup` | `read` | har (discovery run, owner session) | `ofw_get_billing` section `pricing`: your pricing group code and every package it offers, with price, product, services and whether a fee waiver or split payment is available. A plain read; it buys nothing. Mock route `captured` |
| GET    | `/pub/v1/users/registrations` | `read?` | har (discovery run 16) | not built: needs capture: answered 404 with no body |
| GET    | `/pub/v1/users/registrations/feewaiver/welcome` | `read?` | har (discovery run) | not built: needs capture: answered 400 with no body |
| GET    | `/pub/v1/professional/subscription-code-packages` | `read?` | har (discovery run) | not built: needs capture: answered 404 with no body |
| GET | `/pub/v1/users/registrations/{id}` | `read` | har (discovery run 16, owner session) | `ofw_get_registration`; the id is always your own userId, read from `GET /pub/v1/profiles` first. Mock route `captured` |
| GET | `/pub/v1/registrations/experiments` | `read` | har (owner session) | `ofw_get_registration`; every capture an empty list. Mock route `captured` |
| GET | `/pub/v1/users/social/me/social-identities` | `read` | har (owner session) | `ofw_get_registration`; every capture an empty list. Mock route `captured` |
| GET    | `/pub/v1/auth/google/client` | `read` | har (owner session) | `ofw_check_token_issuer` issuer `google`: reports the client id issued, its value withheld. Gate-closed until `OFW_ALLOW_SIGNIN=on`. Mock route `captured` |
| GET    | `/pub/v2/payments/tokens/client_token` | `read` | har (owner session) | `ofw_check_token_issuer` issuer `payments`, sent with `country=US` only (the one captured value): reports the client token and customer id issued, both withheld. Gate-closed until `OFW_ALLOW_SIGNIN=on`. Mock route `captured` |
| POST   | `/pub/v1/users/iterable/jwt-token` | `write-private` | har (owner session) | `ofw_request_messaging_token` (`OFW_ACCOUNT=private`, confirmed first), bodiless, sent with the literal `claim=USER_ID` only, as captured; answers `{ token }`, a JWT: reports the token issued with its algorithm and times, its value withheld. Gate-closed until `OFW_ALLOW_SIGNIN=on`. Mock route `inferred`: har-split skips the token issuers on purpose, so there is no shape file |
| POST   | `/pub/v1/zendesk/getUserJwtToken` | `write-private` | har (owner session) | `ofw_request_support_token` (`OFW_ACCOUNT=private`, confirmed first), bodiless, no query, as captured; answers `{ token }`, a JWT: reports the token issued with its algorithm and times, its value withheld. Gate-closed until `OFW_ALLOW_SIGNIN=on`. Mock route `inferred`: har-split skips the token issuers on purpose, so there is no shape file |

## Messages

Folders (from `GET /pub/v1/messageFolders`, as recorded from live data on 2026-10-31; the guarded run
captured the route, and the mock answers its shape): Inbox, Sent, Drafts, Archived, Action Items, Notifications, All Messages and any
user-made folder. Archived has `folderType` `TRASH`, Notifications `SYSTEM_MESSAGES` and All Messages
`ALL_CORRESPONDENCE`. The server syncs Inbox, Sent and Drafts, and Notifications when asked by name; a
message in any other folder (Archived held two unread ones) is not in its cache. Notifications holds
OFW's own notices to the account holder alone (author `userId` -99, "OFW System Message", `canReply:
false`, one recipient: the account holder), such as "<Name> Report ready for download"; the folder list,
its list page and three notice details are in the owner's session capture and the catalog run's
`messages-system` entry. OFW answered `totalMessageCount: 0` for every
folder, so a folder count cannot prove a sync complete.

| Method            | Path                                                                           | Class                   | Evidence      | Tool                                                                        |
| ----------------- | ------------------------------------------------------------------------------ | ----------------------- | ------------- | --------------------------------------------------------------------------- |
| GET               | `/pub/v1/messageFolders`                                                       | `read`                  | upstream, app, har | `ofw_list_message_folders`, sync                                            |
| POST              | `/pub/v1/messageFolders` | `write-private` | app, har | `ofw_create_message_folder` (D107): `{ name }`, answered 201 with `{ entityId }`. Folders are visible only to their creator (help center, "How do I organize messages into folders?") |
| DELETE            | `/pub/v1/messageFolders/{id}` | `write` | app | not built: needs capture (D114): delete folder |
| DELETE            | `/pub/v1/messageFolders`                                                       | `write`                 | app           | not built: needs owner capture                                              |
| GET               | `/pub/v3/messages` (list)                                                      | `read`                  | upstream, app, har | sync, `ofw_list_drafts`; the Notifications folder by its `SYSTEM_MESSAGES` id, the same query as the inbox (captured seven times in the owner's session) |
| GET               | `/pub/v3/messages/{id}`                                                        | `read-gated`            | upstream, app, har | `ofw_get_message`, sync, `ofw_check_freshness`, `ofw_status`, the walk of `ofw_get_message_reply_chain`. Captured for sent and read inbox messages, with and without files and a reply link, and for three Notifications messages: opening an unread notice marked it read in the list after, with the account holder's own viewed time, so `ofw_get_message` opens a notice whatever the trace gate says; a message that replies to none answers `inReplyTo: null` and `showContext: false`, and `files` holds file ids (D108) |
| GET               | `/pub/v3/messages/{id}/reply-chain`                                            | `read-gated`            | app, har      | `ofw_get_message_reply_chain` (D108): the earlier messages of the thread, newest first, without the message itself, each a full message with `folder` null; an unthreaded message answers `[]`. Captured 49 times, for read messages only, every member read, so whether it marks an unread member read is unknown. The tool refuses an unread or uncached message and, after walking the thread by detail reads of proven-read messages, any thread with an unread or uncached earlier message, before the chain read |
| GET               | `/pub/v3/messages/contacts?includeSelf=true`                                   | `read`                  | app, har      | `ofw_list_message_contacts`: the people you can message, yourself included (D105)    |
| GET               | `/pub/v1/messageRecipientsPVM`                                                 | `read?`                 | app, har      | not built: needs capture (D114): the one capture is a 403 with an empty body, so no answer is known (D105) |
| GET               | `/pub/v3/messages/folders/unread-count?in=INBOX`                               | `read`                  | app, har      | `ofw_list_message_folders` with `includeInboxUnreadCount: true`: `inboxUnreadCount`, one number; it opens no message and marks none read (D105) |
| POST              | `/pub/v3/messages/folders/unread-count`                                        | `write`                 | app           | not built: needs owner capture                                              |
| GET               | `/pub/v3/messages/report`                                                      | `read?` (PDF)           | app           | not built: needs capture (D114); the catalog run sends it only when no mail is unread, and the POST below is the report the app sends (D106). Like the POST it may mark messages read, so R2 shapes its design |
| POST              | `/pub/v3/messages/report` | `report-request` | app, har | `ofw_generate_messages_report` (`OFW_MESSAGES=read`): a bodiless POST answered 202, with the captured query. In the owner's session an unread inbox message read as read right after it with no open between, so it is treated as marking messages read; the owner runs every report at the area's read level with no trace gate (rule 3), so it is sent even while folders hold unread mail. Mock route `inferred` (the answer is an empty 202) |
| GET               | `/ofw/shim/{area}/retrieve-report.form?filename=` (`messages`, `expenses`, ...; a `.zip`) | `read?` | har (link only) | not built: needs capture (D114): the download a report-ready notification links to. No capture fetched it. Its file name is only in the notice's body, which `ofw_get_message` returns as it is (folder `notifications`) |
| POST              | `/pub/v3/messages` | `write-shared` | upstream, app, har | `ofw_save_draft` (`draft: true`, `OFW_MESSAGES=private`). Captured as three draft saves (D107). `ofw_send_message` and `ofw_reply_to_message` send the same body with `draft: false` (a reply adds `replyToId` and `includeOriginal: true`), registered only at `OFW_MESSAGES=shared`: the `draft: false` send and the reply fields come from upstream ofw-mcp's send, and no capture holds a send or a reply (needs capture to confirm). The mock route stays inferred |
| DELETE            | `/pub/v1/messages`                                                             | `write-private`                 | upstream, app | `ofw_delete_draft`, draft cleanup. In the app it also archives a non-draft message, so only the tool-layer checks (cached draft id, Drafts folder; `docs/write-gates.md`) keep it to drafts |
| PATCH             | `/pub/v1/messages`                                                             | `write`                 | app           | not built: moves messages to a folder (query `id=<folderId>`, form `messageIds`); app evidence, not captured |
| POST              | `/pub/v3/messages/affidavit`                                                   | `write`                 | app           | not built: needs capture; once captured, built gate-closed (owner's rule 4): requests a business-records affidavit, a paid OFW service |
| GET               | `/pub/v3/messages/admin-report-data`                                           | `read?`                 | app, har      | not built: needs capture (D114): an admin read; the one capture (fourth discovery run) answered 404 with no body (D108) |
| GET, POST, DELETE | `/pub/v1/autoreply`                                                            | `read?` / `write`       | app, har (GET) | not built: the GET needs capture (D114): its one capture is a 400 with an empty body (D105); setting it needs capture and, once captured, is built gate-closed (owner's rule 4), since the auto-reply answers people for the owner |
| GET               | `/pub/v3/tonecheck/features`                                                   | `read`                  | app, har      | `ofw_get_writing_assistance`: `features`, the ToneMeter and Writing Assistant flags and tone options (D105) |
| PUT               | `/pub/v3/tonecheck/features`                                                   | `write`                 | app           | not built: needs owner capture                                              |
| GET               | `/pub/v1/preferences/ai-writing-assistance`                                    | `read`                  | har           | `ofw_get_writing_assistance`: `aiWritingAssistance`, one boolean (D105)              |
| GET               | `/pub/v1/preferences/ai-writing-assistance/history`                            | `read`                  | app, har      | `ofw_get_writing_assistance` with `includeHistory: true`: `aiWritingAssistanceHistory`, each time the preference was turned on or off (D105); a change on a near day adds `yesterdayTodayTomorrow` and `yesterdayTodayTomorrowTime` to its timestamp |
| GET               | `/pub/v1/preferences/ai-writing-assistance/history/report`                     | `read`                  | app, har      | `ofw_get_writing_assistance_report` (D108): a PDF answered at once to a bare GET (one capture), asked for with `Accept: application/pdf` like every report read; text when the extractor reads it, else the PDF. Mock route `captured` with a binary shape file: `application/pdf`, a `.pdf` attachment, `%PDF-`, asked for with `Accept: application/pdf` (D113) |
| PUT               | `/pub/v1/preferences/ai-writing-assistance?enabled=`                           | `write-private`                 | har           | `ofw_set_writing_assistance` (D107): bodiless, `enabled=true` or `false`, answered 200 with no body |
| PUT               | `/pub/v1/preferences/tonemeter-ai?enabled=`                                    | `write-private`                 | har           | `ofw_set_writing_assistance` (D107): bodiless, `enabled=true` or `false`, answered 200 with no body; no read of it was captured |
| POST              | `/pub/v1/content-analysis/highlights`                                          | `write-private`                 | app, har      | `ofw_request_message_highlights` (D107): `{ source: { type: "message", id }, types: ["calendarEvent"] }`, answered `{ source, matches }`, every capture an empty list. Refused for an unread inbox message, an uncached id and on a no-read day |
| POST              | `/pub/v2/tonecheck` | `write-private` | app, har | `ofw_request_tone_check` (D107): `{ text, sessionId, usage: { objectType, objectId? } }`, answered `{ id, sentences, sessionId, score }`; every capture scored 0 with no flagged sentence. Private (help center, "How do I use Tone Analysis?") |
| POST              | `/pub/v2/tonecheck/rewrite`                                                    | `write`                 | app           | not built: needs capture (D114): Writing Assistant rewrite |

## My Files and attachments

| Method      | Path                          | Class   | Evidence      | Tool                                              |
| ----------- | ----------------------------- | ------- | ------------- | ------------------------------------------------- |
| GET         | `/pub/v1/myfiles?start=&max=&view=myfiles` (0-based; `metadata.last`; the page also sends `sort=creationDate_desc&searchTerm=`)| `read`  | app, har      | `ofw_list_files`. The fifth discovery run's bare `GET /pub/v1/myfiles`, with no query, answered 500, so the tool always sends `start`, `max` and `view` |
| GET         | `/pub/v1/myfiles/{id}`        | `read`  | upstream, app, har | attachment metadata in sync (`OFW_MESSAGES`), and `ofw_get_file` (`OFW_INFOBANK=read`): one record by its id, nothing downloaded. The fifth discovery run opened 17 more records, PDFs (private and shared) and shared JPEGs with a `DEFAULT` thumbnail; the shape gained no key (D110) |
| GET         | `/pub/v1/myfiles/{id}/data`   | `read`  | upstream, app, har | `ofw_download_attachment`: reads a file by its id, never its message; refuses one the cache links to an unread inbox message (D104). Captured as 200 with the bytes (PDFs, one answered as `application/pdf;charset=UTF-8`, and JPEGs) and no `Location`; the My Files page fetches `?thumb=DEFAULT` thumbnails, never sent here. Mock route `captured` with a binary shape file of two bodies, an `inline` `application/pdf` `.pdf` starting `%PDF-` and an `inline` `image/jpeg` `.jpg` starting `FF D8 FF`, asked for with `Accept: */*` as the web app does (D113) |
| GET         | `/pub/v1/myfiles/sharedusers` | `read`  | app, har      | `ofw_list_files` with `includeSharedUsers: true`: `sharedUsers` (the other parent and the children) and `privilegedUsers` (professionals) (D104) |
| PUT, DELETE | `/pub/v1/myfiles/{id}`        | `write` | app           | not built: edit or delete a file                         |
| DELETE      | `/pub/v1/myfiles`             | `write` | app           | not built                                                |
| POST        | `/pub/v3/myfiles/multipart`   | `write-shared` | upstream, app | `ofw_upload_attachment`, `ofw_upload_expense_pdf` |
| POST        | `/pub/v2/files`               | `write` | app           | not built                                                |

## Calendar and events

| Method      | Path                                                                             | Class             | Evidence      | Tool                                            |
| ----------- | -------------------------------------------------------------------------------- | ----------------- | ------------- | ----------------------------------------------- |
| GET         | `/pub/v1/calendar/basic`, `/detailed`                                            | `read`            | upstream, app, har | `ofw_list_events` (detailed by default; basic holds day flags only), `ofw_save_calendar_ics`. Sent bare, without `startDate` and `endDate`, each answered 400 (fourth discovery run); the tool always sends both (D108) |
| GET         | `/pub/v2/calendar/basic`, `/detailed`                                            | `read`            | app, har      | `ofw_list_events` with `version: "v2"`: the reads the current web app sends; the detailed rows add `dropOffParent` and `pickUpParent` (D103) |
| GET         | `/pub/v1/calendar/agenda`, `/pub/v2/calendar/agenda`                             | `read`            | app, har      | `ofw_list_events` with `agenda: true`: one entry per day keyed `YYYY-MM-DD`, each with `calendarItems`, a `guardianData` array and `dateHasEvent` (D103). The bare v1 agenda answered 400 like the bare basic and detailed reads (D108) |
| GET         | `/pub/v1/calendar/icalendar`                                                     | `read`            | app, har      | `ofw_list_events` with `format: "ofw_ics"`: OFW's own export, `text/calendar` asked for with `Accept: application/json` as the web app does; one capture of a month answered an empty body (D103). Mock route `captured` with a binary shape file: `text/calendar`, an `.ics` attachment, `BEGIN:VCALENDAR`, an empty body allowed (D111) |
| GET         | `/pub/v1/calendar/preference`                                                    | `read`            | app, har      | `ofw_get_calendar_preferences`: `weekStartDay`, each connected calendar's display setting, the event-import address (D103) |
| GET         | `/pub/v1/calendar/preference/weekstartday`                                       | `read`            | app, har      | `ofw_get_calendar_preferences` with `includeWeekStartDay: true`: `weekStartDay`, the web app's own request for it, which `GET /pub/v1/calendar/preference` also answers. Mock route `captured` |
| POST        | `/pub/v1/calendar/preference/weekstartday` | `write-private` | app, har | `ofw_set_week_start_day` (D107): `{ weekStartDay }`, `SUNDAY` or `MONDAY` as captured, answered 200 with no body |
| PUT         | `/pub/v1/calendar/preference/generateemailaddress`                               | `write`           | app           | not built                                              |
| PUT         | `/pub/v1/calendar/preference`                                                    | `write`           | app           | not built: needs owner capture                         |
| PUT         | `/pub/v1/calendar/icalendar`                                                     | `write`           | app           | not built: needs owner capture                         |
| POST        | `/pub/v2/calendar/agenda`                                                        | `write`           | app           | not built: needs owner capture                         |
| GET         | `/pub/v3/events/{id}`                                                            | `read`            | upstream, app, har | `ofw_get_event` (D103): while `OFW_ALLOW_TRACE` is off, only after its history shows the owner created the event or already viewed it (owner rule 3); `ofw_update_event`, `ofw_delete_event` re-reads, so the row itself carries no gate |
| POST        | `/pub/v3/events`                                                                 | `write-shared`           | upstream, app, har | `ofw_create_event`                         |
| PUT         | `/pub/v3/events/{id}`                                                            | `write-shared`    | upstream, app, har | `ofw_update_event`; `publicFlag: false` passes at `private` |
| DELETE      | `/pub/v3/events/{id}`                                                            | `write-private`   | upstream, app, har | `ofw_delete_event`, which refuses a shared event below `shared` |
| POST        | `/pub/v3/events/{id}`                                                            | `write`           | app           | not built: needs owner capture                         |
| DELETE      | `/pub/v3/events/recurrences/{id}`                                                | `write`           | app           | not built: needs owner capture                         |
| POST        | `/pub/v3/events/recurrences/{id}/history`                                        | `write`           | app           | not built: needs owner capture                         |
| GET         | `/pub/v3/events/recurrences/{id}`                                                | `read`            | app, har      | `ofw_get_event` with `series: true`: every occurrence of a series; while `OFW_ALLOW_TRACE` is off only for an event the owner created; the id is the event's internal `eventId`, not its `eventRecurrenceId` (D103) |
| GET         | `/pub/v3/events/recurrences/{id}/history`                                        | `read`            | app, har      | `ofw_get_event_history`: rows of `action` (Created, Updated, First Viewed), `dateTime` and `changingUser`; the id is an `eventRecurrenceId` (D103) |
| GET         | `/pub/v3/events/email-import/draftevents`                                        | `read`            | app, har      | `ofw_list_email_import_drafts`: every capture an empty list, so the row shape is unknown (D103) |
| GET         | `/pub/v1/import/features`                                                        | `read`            | app, har      | `ofw_get_calendar_import_features`: one flag, `canImport` (D103) |
| POST        | `/pub/v1/import/events`                                                          | `write`           | app           | not built                                              |
| GET         | `/pub/v1/calendar/connected`                                                     | `read`            | app, har      | `ofw_list_connected_calendars`                         |
| POST        | `/pub/v1/calendar/connected`                                                     | `write`           | app           | not built                                              |
| GET         | `/pub/v1/calendar/connected/{id}/history`                                        | `read`            | app, har      | `ofw_get_connected_calendar_history`: rows of `action` (Created, Subscribed, Unsubscribed), `dateTime` and `changingUser` (D103) |
| GET         | `/pub/v1/calendar/connected/event/{id}`, `/pub/v2/calendar/connected/event/{id}` | `read`            | app, har      | `ofw_get_connected_event`: v2 with `ccSubscriptionId` when `subscriptionId` is given, else v1; the same object either way (D103) |
| GET         | `/pub/v1/calendar/connected/preferences`                                         | `read`            | app, har      | `ofw_list_connected_calendars` with `includePreferences: true`: a map of calendar id to name, colour and whether it is shown (D103) |
| PATCH       | `/pub/v1/calendar/connected/preferences`                                         | `write`           | app           | not built                                              |
| PATCH       | `/pub/v1/calendar/connected/{id}`, `/{id}/active`                                | `write`           | app           | not built                                              |

## Holidays and parenting schedules

| Method                  | Path                                                                                      | Class             | Evidence | Tool                                                                    |
| ----------------------- | ----------------------------------------------------------------------------------------- | ----------------- | -------- | ----------------------------------------------------------------------- |
| GET                     | `/pub/v3/holidays?year=&start=&max=` (1-based; `metadata.last`)                           | `read`            | app, har | `ofw_list_holidays`: every capture an empty page, so a row's shape is unknown (D103) |
| POST                    | `/pub/v3/holidays`                                                                        | `write`           | app      | not built                                                                  |
| GET, PUT, DELETE        | `/pub/v3/holidays/{id}`                                                                   | `read?` / `write` | app      | not built                                                                  |
| GET                     | `/pub/v3/holidays/{id}/history`                                                           | `read?`           | app      | not built                                                                      |
| POST                    | `/pub/v3/holidays/{id}/history`                                                           | `write`           | app      | not built: needs owner capture                                             |
| GET                     | `/pub/v3/holidays/common?year=`, `/common/{id}?yearBegin=&yearEnd=`                       | `read`            | app, har | `ofw_list_common_holidays`: the preset holidays of a year, or one of them (its `holidayDateId`) across a range of years (D103) |
| GET                     | `/pub/v1/parentingschedules?start=&max=&status=` (1-based; `metadata.last`; `ACTIVE` or `OTHER`) | `read`     | app, har | `ofw_list_parenting_schedules`, `status` option (D104): `ACTIVE` answered empty, `OTHER` one ended schedule |
| POST                    | `/pub/v1/parentingschedules`                                                              | `write`           | app      | not built                                                                  |
| PUT                     | `/pub/v1/parentingschedules`                                                              | `write`           | app      | not built: needs owner capture                                             |
| GET                     | `/pub/v1/parentingschedules/{id}`                                                         | `read`            | app, har | `ofw_get_parenting_schedule`: the same object as its list row (D104)       |
| PATCH                   | `/pub/v1/parentingschedules/{id}?status=VIEWED` | `write-private` | app, har (owner session, twice) | `ofw_mark_parenting_schedule_viewed` (`OFW_CALENDAR=private`, confirmed first): the web app's view mark, bodiless, answered `{ status: "VIEWED" }`; gate-closed until `OFW_ALLOW_TRACE=on`. Gate class `write`, and the allowlist row takes exactly `?status=VIEWED` (`exactQuery`), so `status=REQUESTED`, which the app code also names, and any content edit stay refused. Mock route `captured`, bodiless |
| PUT, DELETE             | `/pub/v1/parentingschedules/{id}` | `write` | app | not built: needs capture (D114): a content edit or delete |
| GET                     | `/pub/v1/parentingschedules/{id}/history`                                                 | `read`            | app, har | `ofw_get_parenting_schedule_history`: rows of `action` (Created, Ended), `dateTime` and `changingUser` (D104) |
| PATCH                   | `/pub/v1/parentingschedules/{id}/history`                                                 | `write`           | app      | not built: needs owner capture                                             |
| PUT                     | `/pub/v1/parentingschedules/{id}/render`                                                  | `write`           | app      | not built: a PUT, so treated as a write until the HAR shows it changes nothing |
| GET                     | `/pub/v1/parentingschedules/templates?start=&max=` (0-based; `metadata.last`)             | `read`            | app, har | `ofw_list_schedule_templates`: the preset rotations, each with 14 days of guardians (D104) |
| PUT                     | `/pub/v1/parentingschedules/templates`                                                    | `write`           | app      | not built: needs owner capture                                             |
| GET                     | `/pub/v1/parentingschedules/templates/{id}/customized?startDate=&interval=`               | `read?`           | app      | not built: needs owner step capture; the discovery run had no template id, `startDate` or `interval` to send and sent none (D108) |
| POST                    | `/pub/v2/parent-schedules`, `/pub/v3/parent-schedules`                                    | `write`           | app      | not built                                                                      |
| POST                    | `/pub/v1/custody-ai/parse-schedule`                                                       | `write`           | app      | not built: an AI parse; a POST, so a write until shown otherwise               |

## Schedule change requests and decisions

| Method    | Path                                                | Class             | Evidence | Tool                                                       |
| --------- | --------------------------------------------------- | ----------------- | -------- | ---------------------------------------------------------- |
| GET       | `/pub/v1/schedulechangerequests?createDateStart=&createDateEnd=` (both empty, or both `YYYY-MM-DD`) | `read` | app, har | `ofw_list_schedule_change_requests`, area `calendar`: every capture an empty list, so a row's shape is unknown (D104) |
| GET       | `/pub/v1/schedulechangerequests/report`             | `read`            | har      | `ofw_get_schedule_change_report`, area `calendar` (D108): a PDF answered at once to a bare GET (one capture, from an account with no requests), asked for with `Accept: application/pdf`; text when the extractor reads it, else the PDF. Mock route `captured` with a binary shape file: `application/pdf`, a `.pdf` attachment, `%PDF-`, asked for with `Accept: application/pdf` (D113) |
| POST      | `/pub/v1/schedulechangerequests`                    | `write`           | app      | not built: needs capture; once captured, built gate-closed (owner's rule 4): sends a request to the other parent |
| GET, PUT  | `/pub/v1/schedulechangerequests/{id}`               | `read?` / `write` | app      | not built                                                         |
| GET       | `/pub/v1/schedulechangerequests/{id}/history`       | `read?`           | app      | not built                                                         |
| POST      | `/pub/v1/schedulechangerequests/{id}/history`       | `write`           | app      | not built: needs owner capture                                    |
| PATCH     | `/pub/v1/schedulechangerequests/{id}/status`        | `write`           | app      | not built: needs capture; once captured, built gate-closed (owner's rule 4): accept or decline         |
| POST      | `/pub/v1/schedulechangerequests/{id}/counter-offer` | `write`           | app      | not built: needs capture; once captured, built gate-closed (owner's rule 4): answers the other parent  |
| POST      | `/pub/v1/report/scheduleChangeRequestHistory`       | `write` (PDF)     | app      | not built: report by POST; whether it changes anything is unknown |
| GET       | `/pub/v1/decisions`                                 | `read`            | app, har | `ofw_list_decisions`; the capture holds two empty lists           |
| POST      | `/pub/v1/decisions`                                 | `write`           | app      | not built: needs capture; once captured, built gate-closed (owner's rule 4): proposes a decision       |
| GET       | `/pub/v1/decisions/{id}`                            | `read?`           | app      | not built                                                         |
| POST      | `/pub/v1/decisions/{id}`                            | `write`           | app      | not built: needs capture; once captured, built gate-closed (owner's rule 4) |
| GET       | `/pub/v1/decisions/report`                          | `read`            | app, har | `ofw_get_decisions_report`: a PDF answered at once, `includeArchived` and `includeHistory` false as captured (D106). Mock route `captured` with a binary shape file: `application/pdf`, a `.pdf` attachment, `%PDF-`, asked for with `Accept: application/pdf` (D113) |
| PATCH     | `/pub/v1/decisions/{id}/agreement`                  | `write`           | app      | not built: needs capture; once captured, built gate-closed (owner's rule 4): agree or disagree         |
| PATCH     | `/pub/v1/decisions/{id}/archive-status`             | `write`           | app      | not built                                                         |

## Calls

| Method | Path                                                            | Class         | Evidence | Tool                                        |
| ------ | --------------------------------------------------------------- | ------------- | -------- | ------------------------------------------- |
| GET    | `/pub/v1/calls/log?page=&size=` (1-based; `metadata.last`)      | `read`        | app, har | `ofw_list_calls`                            |
| GET    | `/pub/v1/calls/{id}`                                            | `read`        | app, har | `ofw_get_call`                              |
| GET    | `/pub/v1/calls/{id}/{artifact}`                                 | `read?`       | app      | not built: needs capture (D114): recording or transcript (Max plan) |
| GET    | `/pub/v1/calls/consent`                                         | `read`        | app, har | `ofw_get_call_consent`                      |
| GET    | `/pub/v1/calls/consent/history`                                 | `read`        | app, har | `ofw_get_call_consent` with `includeHistory: true`: `consentHistory`, rows of `description` and `timestamp` (D104) |
| GET    | `/pub/v1/calls/transcripts-available`, `/transcripts-requested` | `read`        | app, har | `ofw_get_call_features` with `includeTranscripts: true`: one boolean, and `allTranscriptsRequested` with `transcriptErrorDetails`, both sent without the query the app code gives the second (`sortDirection`, `ids` of the shown calls), as captured (D104) |
| GET    | `/pub/v1/calls/activity-report`                                 | `read`        | app, har | `ofw_get_calls_activity_report`: a PDF answered at once for `since` through `until`; recordings and transcripts always false (D106). Mock route `captured` with a binary shape file: `application/pdf`, a `.pdf` attachment, `%PDF-`, asked for with `Accept: application/pdf` (D113) |
| GET    | `/pub/v1/calls/features`                                        | `read`        | app, har | `ofw_get_call_features`                     |
| PUT    | `/pub/v1/calls/consent`                                         | `write`       | app      | not built: needs capture; once captured, built gate-closed (owner's rule 4): grants or withdraws call consent, co-parent-visible |
| POST   | `/pub/v1/calls/report`                                          | `report-request`       | app, har | `ofw_request_calls_report` (D106), from `OFW_CALLS=read` (rule 3): a bodiless POST answered 202 with no body; the report arrives as a "Calls Report ready for download" message in your Notifications folder. Recordings, transcripts and `sendToCustomerServiceNotes` always false. Mock route `captured`: a binary shape file of the empty 202 (D111) |
| POST   | `/pub/v1/calls/{id}/request-transcript`, `/request-transcripts` | `write`       | app      | not built                                          |
| POST   | `/pub/v1/calls/rebuild-artifacts`                               | `write`       | app      | not built                                          |
| POST   | `/pub/v1/calls/request-transcripts`                             | `write`       | app      | not built: needs owner capture                     |
| POST   | `/pub/v1/calls/{id}`                                            | `write`       | app      | not built: needs owner capture                     |
| POST   | `/pub/v1/calls/consent/history`                                 | `write`       | app      | not built: needs owner capture                     |
| PUT    | `/pub/v1/calls/log`                                             | `write`       | app      | not built: needs owner capture                     |

## Expenses, payments and child support

| Method            | Path                                                                           | Class             | Evidence      | Tool                                                         |
| ----------------- | ------------------------------------------------------------------------------ | ----------------- | ------------- | ------------------------------------------------------------ |
| GET               | `/pub/v2/expense/categories`                                                   | `read`            | upstream, har (discovery run) | `ofw_list_expense_categories` with `version: "v2"`: the v3 rows as `data`, with paging `metadata` (`perPage`, `currentPage`, `page`, `count`, `first`, `last`); the one capture is a bare GET answering one page of 20 with `last: true`, so no next-page query is known. The v3 list is the one the web app calls. Mock route `captured` |
| GET               | `/pub/v3/expense/categories`                                                   | `read`            | app, har | `ofw_list_expense_categories` |
| GET               | `/pub/v2/expense/categories/{id}`                                              | `read`            | app, har | `ofw_get_expense_category`: one category, the same object as its row in the v3 list (D101) |
| POST, PUT, DELETE | `/pub/v2/expense/categories`, `/pub/v2/expense/categories/{id}`               | `write`           | app           | not built                                                           |
| DELETE            | `/pub/v3/expense/categories`                                                   | `write`           | app           | not built: needs owner capture                                      |
| GET               | `/pub/v2/expense/expenses/totals`                                              | `read`            | upstream, app, har | `ofw_get_expense_totals`: two formatted strings, `amountOwesFmt` and `amountOwedFmt` |
| GET               | `/pub/v2/expense/expenses` (list)                                              | `read`            | upstream, app, har | `ofw_list_expenses`; one page of five rows captured |
| GET | `/pub/v2/expense/expenses/payable` | `read` | app, har (discovery run 16) | `ofw_get_expense_payments` section `payable`: the expenses you can pay now. Mock route `captured` |
| GET               | `/pub/v2/expense/expenses/{id}`                                                | `read`            | upstream, app, har | `ofw_get_expense` (D105); `ofw_update_expense` and `ofw_mark_expense_reimbursed` also re-read it |
| GET               | `/pub/v2/expense/expenses/{id}/history`                                        | `read`            | app, har | `ofw_get_expense_history`: rows of `historyText`, the link fields null in every capture (D102) |
| GET               | `/pub/v2/expense/expenses/{id}/report`                                         | `read`            | app, har | `ofw_get_expense_report`: a PDF of one expense, asked for with `Accept: application/pdf`; text when the extractor reads it, else the PDF (D102). Mock route `captured` with a binary shape file: `application/pdf`, a `.pdf` attachment, `%PDF-` (D111) |
| GET               | `/pub/v2/expense/expenses/report`                                              | `read?` (PDF)     | app, har      | not built: needs capture (D114): the one capture is a 400 with an empty body, so no answer is known; the POST below is the report the app sends (D106) |
| POST              | `/pub/v2/expense/expenses/report`                                              | `report-request`           | app, har      | `ofw_request_expenses_report` (D106), from `OFW_EXPENSES=read` (rule 3): a bodiless POST answered 202 with no body, by date range and `statusFilters` or by `ids`, as the two captures send it; the report arrives as an "Expenses Report ready for download" message in your Notifications folder. Always `sendToCustomerServiceNotes=false`. Mock route `captured`: a binary shape file of the empty 202 (D111) |
| GET               | `/pub/v2/expense/status`                                                       | `read`            | app, har | `ofw_list_expense_statuses`: the status groups of the web app's filter (D101) |
| GET               | `/pub/v1/expense/features`                                                     | `read`            | app, har | `ofw_get_expense_features`: one number, `numberOfPaymentsAllowed`, its meaning undocumented (D101) |
| GET               | `/pub/v2/expense/scheduled`                                                    | `read`            | app, har | `ofw_list_scheduled_expenses`: every capture was an empty list, so the row shape is unknown (D101) |
| POST              | `/pub/v2/expense`                                                              | `write-shared`           | upstream, app | `ofw_create_expense`                                         |
| POST              | `/pub/v2/expense/expenses`                                                     | `write`           | app           | not built: needs owner capture                                      |
| PUT, DELETE       | `/pub/v2/expense/expenses/{id}`                                                | `write-shared`           | upstream, app | `ofw_update_expense`; delete not built                           |
| PUT               | `/pub/v2/expense/expenses/{id}/status`                                         | `write-shared`           | upstream, app | `ofw_mark_expense_reimbursed`                                |
| PUT               | `/pub/v2/expense/expenses/{id}/request_receipt`                                | `write`           | app           | not built                                                           |
| PUT               | `/pub/v2/expense/expenses/{id}/history`                                        | `write`           | app           | not built: needs owner capture                                      |
| GET | `/pub/v2/expense/payments` | `read` | app, har (discovery run 16, owner session) | `ofw_get_expense_payments` section `payments` (default), sent with `size` (10 as captured). Mock route `captured` |
| GET | `/pub/v2/expense/payments/status` | `read` | app, har (discovery run 16, owner session) | `ofw_get_expense_payments` section `statuses`. Mock route `captured` |
| GET | `/pub/v2/expense/payments/status/description` | `read` | app, har (discovery run 16, owner session) | `ofw_get_expense_payments` section `statuses`. Mock route `captured` |
| GET | `/pub/v1/expense/payments/accounts` | `read` | har (discovery run 16, owner session) | `ofw_get_expense_payments` section `accounts`, paged by `start` and `max` (0 and 2 as captured); every capture an empty list. Mock route `captured` |
| GET | `/pub/v1/expense/payments/status` | `read` | har (discovery run 16, owner session) | `ofw_get_expense_payments` section `setup`: each parent's payment setup and the plan's payment allowance. Mock route `captured` |
| GET               | `/pub/v1/expense/payments/customers/me`                                        | `read?`           | har (owner session) | not built: needs capture: answered 404 in all four captures |
| GET, POST         | `/pub/v2/childsupport`                                                         | `read?` / `write` | app, har      | not built: needs capture (D114): the bare `GET` answered 404 with no body for this account, again in the fifth discovery run (D110) |
| GET               | `/pub/v2/childsupport/{id}/history`                                            | `read?`           | app           | not built: needs owner step capture; the discovery run had no id to send and sent none (D108) |
| PUT               | `/pub/v2/childsupport/{id}/recurrences/stop`                                   | `write`           | app           | not built                                                           |

## Journal

| Method             | Path                                                                 | Class                   | Evidence      | Tool                                      |
| ------------------ | -------------------------------------------------------------------- | ----------------------- | ------------- | ----------------------------------------- |
| GET                | `/pub/v1/journals?start=&max=` (1-based as sent; optional `type`, `JOURNAL` or `CHECKIN`) | `read-gated` | upstream, app, har | `ofw_list_journal_entries`: rows of `note`, `type`, `author`, `viewableToUsers` and more. A list that shows the other parent's shared entries is treated as stamping "First Previewed" on them (help center); your own entries are never stamped. With any of `shared`, `hasLocation`, `hasAttachment`, `userIds`, `startDate` and `endDate`, it sends the filtered page the web app sends (`start=0&max=50` and the filters in the captured order; `userIds`, `startDate` and `endDate` always, empty when unset); only that first page is captured, so a filtered `start` other than 1 is refused, and `type` is never sent with the filters. While `OFW_ALLOW_TRACE` is off the tool reads your `userId` (`GET /pub/v1/profiles`) and always sends the filtered page with `userIds` set to you, so only your own entries are listed; `userIds` naming anyone else is refused. With the gate on, every entry is listed. |
| GET                | `/pub/v1/journals/{id}`                                              | `read-gated`           | app, har      | `ofw_get_journal_entry` (D110): the entry as its list row, with each attachment's full file record (its `createdDateTime` an object, where the list row's is null). One capture, the fifth discovery run, of an own private entry with one shared JPEG. Treated as stamping "First Viewed" on an entry the co-parent shared (help center, "How do I create, edit or delete a check-in?"). While `OFW_ALLOW_TRACE` is off the tool first reads the entry's history and your `userId`, and sends this only for an entry whose history has a `Created` or `First Viewed` row of yours. Takes no query |
| GET                | `/pub/v1/journals/{id}/history`                                      | `read`           | app, har      | `ofw_get_journal_entry`, as its trace check while `OFW_ALLOW_TRACE` is off and with `includeHistory: true` (D110): `{ history }`, rows of `action`, `dateTime` (with the near-day keys), `changingUser` and `locationMayBeMocked`; the one capture, of a private entry, holds one `Created` row; on a shared entry it also shows the previewed and viewed times (help center, same page), whose action strings no capture shows (`First Previewed` and `First Viewed` are assumed, as the calendar history spells `First Viewed`). Treated as recording nothing, like the calendar event history (tested 2026-12-01). Takes no query |
| PATCH              | `/pub/v1/journals/{id}?status=viewed` | `write-private` | app, har (owner session, four times) | `ofw_mark_journal_entry_viewed` (`OFW_JOURNAL=private`, confirmed first): the app's "first viewed" mark, bodiless, each capture answering `{ status: "viewed" }`; gate-closed until `OFW_ALLOW_TRACE=on`. Gate class `write`, not `stamps-view`, so `OFW_JOURNAL=read` cannot send it, and the row takes exactly `?status=viewed` (`exactQuery`), so no content edit passes. Mock route `captured`, bodiless; it counts as a view on every entry |
| POST               | `/pub/v1/search/journals`                                            | `read?`                 | app           | not built: a search by POST; settle with the HAR |
| GET                | `/pub/v2/journals/report`                                            | `read`                  | app, har      | `ofw_get_journal_report`: a PDF of every entry answered at once (D106), from `OFW_JOURNAL=read` with no trace gate: the owner runs every report at its area's read level (rule 3); no capture shows whether it records "First Previewed" on the entries it shows. Mock route `captured` with a binary shape file: `application/pdf`, a `.pdf` attachment, `%PDF-`, asked for with `Accept: application/pdf` (D113). |
| POST               | `/pub/v2/journals/report`                                            | `report-request`                | app, har      | `ofw_request_journal_report` (D106), from `OFW_JOURNAL=read` with no trace gate (rule 3): a bodiless POST answered 202 with no body; the report arrives as a "Journals Report ready for download" message in your Notifications folder. Always `sendToCustomerServiceNotes=false`. Mock route `captured`: a binary shape file of the empty 202 (D111). |
| POST               | `/pub/v1/journals`                                                   | `write-private`                 | upstream, app | `ofw_create_journal_entry`                |
| POST               | `/pub/v2/journals`                                                   | `write`                 | app           | not built: needs capture: the app code names it beside v1; `ofw_create_journal_entry` sends v1 only |
| PUT, DELETE        | `/pub/v2/journals/{id}`, `/pub/v1/journals/{id}`, `/pub/v1/journals` | `write` | app | not built: needs capture (D114): no capture of a content edit or delete (D107) |
| PATCH              | `/pub/v2/journals/{id}`, `/pub/v1/journals` | `write` | app | not built: needs capture (D114): no capture of a content edit (D107). `PATCH /pub/v1/journals/{id}` is the view mark above; any other query on it stays refused (`exactQuery`) |

## InfoBank

| Method | Path                                                                                    | Class                | Evidence | Tool                                                                              |
| ------ | --------------------------------------------------------------------------------------- | -------------------- | -------- | --------------------------------------------------------------------------------- |
| GET    | `/ofw/infobank.form`, `/ofw/infobank/activities.form`, `/ofw/infobank/addressbook.form?section=0`, `/ofw/infobank/childcare.form`, `/ofw/infobank/classschedule.form`, `/ofw/infobank/education.form`, `/ofw/infobank/emergency.form`, `/ofw/infobank/familyvitals.form`, `/ofw/infobank/financial.form`, `/ofw/infobank/insurance.form`, `/ofw/infobank/medical.form`, `/ofw/infobank/medinsurance.form`, `/ofw/infobank/physicans.form`, `/ofw/infobank/religion.form`, `/ofw/infobank/schools.form`, `/ofw/infobank/teachers.form` | `stamps-view` | app, har (saved pages 41 and 42, discovery run) | `ofw_get_infobank_page` (`OFW_INFOBANK=read`) `section` `home` or the section name, the address book sent with `section=0` as the menu links it: parses the page's Last viewed panel (each member's name and time, `Never` as null), the member tabs some sections show (`?uid=`, `?scheduleOwnerId=` or `#` links: userId, name, which one the page opened), each entry table with header cells (id, columns as shown, rows as cells by position) and the notes shown in place of entries. Every saved entry table held a header row and no data row, so no row layout is known. Each saved page showed your own Last viewed time as its load time, so a page load is treated as recording your own Info Bank visit, which the owner accepts at `OFW_INFOBANK=read` with no gate (rule 3), as for the Last Viewed POST. Sent with the bearer token only (`requestPage`); a redirect, a 401, a 429 or a page without the Info Bank title and Last viewed panel fails closed with nothing retried. The Family Vitals and Health values load from the two `details.json` rows below. Mock routes `inferred`: HTML pages have no JSON shape |
| GET    | `/ofw/infobank/api/familyvitals/details.json`, `/ofw/infobank/api/medical/details.json` | `stamps-view` | har (named in the saved pages' own script; fourth discovery run, catalog run, owner session) | `ofw_get_infobank_details` (`OFW_INFOBANK=read`): `section` `familyvitals` or `medical`, sent with `ts` (milliseconds) and `id` (the member's user id) as captured. Each answered 200 with JSON for one family member: Family Vitals sizes, measurements and a summary, and the Health lists (conditions, medications, immunizations, incidents, procedures, test results, providers, insurance); the /pub API covers none of it. Every captured list was empty, so no row shape is known. Class `stamps-view` (D077's design input): an Info Bank page load most likely records your own section visit, which the owner accepts with no gate (rule 3). The Family Vitals summary carries `ssn`, so the tool withholds a Social Security number unless `includeSsn: true`. The web app itself sends this request with its session cookie and no bearer token (5 such requests in the owner session capture); the server sends its bearer token only and keeps no cookie, so whether OFW serves it is known only at the first live call. A non-JSON answer, a redirect, a 401 or a 429 fails with OFW's answer and nothing is retried (`requestLegacyJson`). Shape files built from the saved answers with `har-split.mjs`'s own shaping rules, since the script keeps `/pub/` entries only; mock routes `captured` |

## Legacy web pages

Captured in the fourth discovery run (D108). They are the old web app's session pages; each row says
what the /pub API already covers and what it does not. Under R8 (D114) they are all to build; the
money, sign-in and session rows are built gate-closed.

| Method | Path | Class | Evidence | Tool |
| ------ | ---- | ----- | -------- | ---- |
| GET    | `/ofw/appv2/home.form`, `/ofw/appv2/messageboard.form`, `/ofw/appv2/myfiles.form`, `/ofw/appv2/localstorage.json` | `read` | har (discovery run; `home.form`, `myfiles.form` and `localstorage.json` also owner session) | `ofw_get_app_session` `page` `home`, `messageboard`, `myfiles` or `localstorage`: each answered the same JSON, the signed-in user's id, name, initials, colour, role flags, locale and time zone (also in `GET /pub/v2/profiles` and `GET /pub/v1/profiles`), client-view-mode fields, the three `.form` pages a `redirectUrl`, and `auth`, a 91-character sign-in token the app stores, a new value per request. A token issuer under owner rule 6: gate-closed until `OFW_ALLOW_SIGNIN=on`, and `auth` and `cvmSessionId` are never returned, each replaced by `[withheld]` and described by kind and length only. Old pages, sent with the bearer token only (`requestLegacyJson`). Shape files built like the Info Bank ones; mock routes `captured` |
| GET    | `/ofw/myaccount/myprofile.form`, `/ofw/myaccount/notifications.form`, `/ofw/myaccount/colormanagement/managecolors.form` | `read` | har (fourth discovery run, catalog run) | `ofw_get_account_settings` (`OFW_ACCOUNT=read`): `profile`, `notifications` and `colors`, the My Account form data. The profile, address and contact fields are also in `GET /pub/v2/profiles`; only here: date of birth, title, credential and referral, the email, text and push notification settings, and the colour preferences. The web app itself sends these pages with its session cookie and no bearer token (the owner session capture shows it for the Info Bank and `localstorage.json` requests); the server sends its bearer token only and keeps no cookie, so whether OFW serves it is known only at the first live call. A non-JSON answer, a redirect, a 401 or a 429 fails with OFW's answer and nothing is retried (`requestLegacyJson`). Shape files built like the Info Bank ones; mock routes `captured` |
| GET    | `/ofw/myaccount/loginsecurity.form` | `read` (JSON) | har (fourth discovery run) | `ofw_get_login_security`: the security question, `hasSecurityCode` and contact details; `securityAnswer1` and `securityCode` withheld. Gate-closed until `OFW_ALLOW_SIGNIN=on`. Mock route `inferred`: har-split shapes `/pub/` entries only |
| GET    | `/ofw/myaccount/promocodes/popup/getmore.form`, `/ofw/analytics.json` | `read` | har (discovery run 16; `analytics.json` also owner session) | `ofw_get_billing` sections `codePackages` (the parent-account code packages the page offers professionals, each with quantity and price) and `analytics` (the app's analytics record of the account: plan, My Files space, ToneMeter, creation and expiry dates, auto-renew, role, state, city and postal code). Plain reads: they buy and send nothing, so no gate. Old pages, sent with the bearer token only, as above (`requestLegacyJson`). Shape files built like the Info Bank ones; mock routes `captured` |
| GET    | `/ofw/expenses/categories.form`, `/ofw/expenses/report.form` | `read` | har (fourth discovery run) | `ofw_get_expense_forms` (`OFW_EXPENSES=read`): `categories` and `report`, the old category page and report form, JSON; `GET /pub/v3/expense/categories` and the expense report tools cover the same data. Old pages, sent with the bearer token only, as above. Shape files built like the Info Bank ones; mock routes `captured` |
| GET    | `/ofw/expenses.form` | `read` | har (discovery run) | `ofw_get_legacy_page` page `expenses` (`OFW_EXPENSES=read`): the old Expense Log page answered an HTML shell, title "Expenses - Expense Log", no heading and no JSON data; the tool reports its title, headings, length and whether it is empty, never the markup. Its expenses are in `GET /pub/v2/expense/expenses`. No Last Viewed panel in the page, so treated as a plain read. Mock route `inferred`: an HTML page has no JSON shape |
| GET    | `/ofw/keepalive.form` | `read` | har (owner session) | `ofw_get_session_status` check `keepalive`, sent with `java=true` only, as captured; answers `"OK"`. Gate-closed until `OFW_ALLOW_SIGNIN=on`. Mock route `inferred`: har-split shapes `/pub/` entries only |
| POST   | `/ofw/keepalive.form` | `write-private` | har (owner session) | `ofw_request_session_keepalive` (`OFW_ACCOUNT=private`, confirmed first), bodiless, sent with `initial=true` only, as captured; answers `"OK"`. Gate-closed until `OFW_ALLOW_SIGNIN=on`. Mock route `inferred`: har-split shapes `/pub/` entries only |
| GET    | `/ofw/loginstatus.json` | `read` | har (owner session) | `ofw_get_session_status` check `status` (default): `{status}`, `OK` in every capture. Gate-closed until `OFW_ALLOW_SIGNIN=on`. Mock route `inferred`: har-split shapes `/pub/` entries only |
| GET    | `/ofw/home/orphan.form`, `/ofw/calendar/invalidaccess.form` | `read` | har (discovery run) | `ofw_get_legacy_page` pages `orphan` (`OFW_ACCOUNT=read`; answered `{}`, reported as empty) and `calendar-invalidaccess` (`OFW_CALENDAR=read`; the Insufficient Permissions error page, an empty title and that heading). Each page opens only with its own area; another is refused with `PAGE_AREA_OFF` before any request. Plain reads, sent with the bearer token only (`requestPage`). Mock routes `inferred`: `{}` and an HTML page give no shape to hold |
| GET    | `/ofw/calendar`, `/ofw/expenses`, `/ofw/expenses/popup`, `/ofw/infobank`, `/ofw/myaccount` | `read?` | har | not built: needs capture (D114): each answered 403 |
| GET    | `/ofw/account.form`, `/ofw/mycases/popup/addclient/step1.form` | `read?` | har | not built: needs capture (D114): each answered 404; the second is a professional page |
| GET    | `/ofw/accountsetup.form`, `/ofw/history.form`, `/ofw/home.form`, `/ofw/myaccount/usermanagement.form` | `read?` | har | not built: needs capture (D114): no answer was recorded (status 0); the user management data is in `GET /pub/v1/users/user-management-data` |
| GET    | `/ofw/expenses/ofwpay.form`, `/ofw/expenses/payments.form`, `/ofw/expenses/payments/popup`, `/ofw/expenses/recurringpayments.form`, `/ofw/expenses/recurringpayments/popup`, `/ofw/myaccount.form`, `/ofw/myaccount/billing.form` | `read?` | har (discovery, no answer) | not built: needs capture (blocked by the capture guard, status 0) |
| PATCH  | `/ofw/myaccount.form` | `write` | app | not built: needs owner capture |
| POST   | `/ofw/signup/changepassword.form` | `write` | app | not built: to build, gate-closed (rule 6, sign-in): a password change |

## Other reads

| Method | Path                                                             | Class   | Evidence | Tool                                          |
| ------ | ---------------------------------------------------------------- | ------- | -------- | --------------------------------------------- |
| GET    | `/pub/v1/intake`                                                 | `read?` | app      | not built: to build, gate-closed (money; captured in discovery run 16): a billing intake flow |
| POST   | `/pub/v1/content-analysis/extractions` | `write` | app      | not built: AI analysis by POST; no capture (the highlights request is under Messages) |

## To build (R8)

Rows the catalog once listed as never built on an agent's reason, lifted by R8 (D114). Their build
order is in `docs/plans/mock-ofw.md`, "R8 build-out".

| Method | Path | Class | Evidence | Tool |
| ------ | ---- | ----- | -------- | ---- |
| GET    | `/pub/v1/professional/search` | `read?` | har (fourth discovery run, D108) | not built: needs capture (D114): answered 400 with no query |

Groups the app code names whose methods and paths no capture holds yet:

| Group                                            | Examples                                                                                     | Status                                                                 |
| ------------------------------------------------ | -------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| Practitioner, admin and Custody Schedule Builder | `/pub/v1/professional/*`, `/pub/v2/professional/*`, `/pub/v1/admin/*`, `/pub/csb/*`          | needs capture (D114)                                                   |
| Integrations                                     | `/pub/v1/clio/*`, Clara; Zendesk and Iterable beyond their built token POSTs                 | needs capture (D114); a request that reaches a person needs owner decision |
| App telemetry and UI state                       | `/pub/v1/tracking/batch/events`, `/pub/v1/render-flag`, `/link-to-pro-modal-status`          | needs capture (D114)                                                   |
| Account changes affecting others                 | `/pub/v1/users/{id}/deactivate`, `/reactivate`                                               | needs capture (D114)                                                   |

## Built gate-closed (owner rules 4 and 6)

Built like every endpoint (owner rule 1), then gate-closed: no tool call reaches OFW until the owner opens
its gate. Each needs a capture first where none is listed. Token issuers are built gate-closed too.

| Group                         | Examples                                                                                                                                                                                                                              | Reason                                   |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------- |
| Money movement and billing    | `/pub/v1/payments/tokens/*`, `/pub/v2/expense/payments` POST, `/ofw/expenses/*payments*`, subscription purchases and changes, applying a coupon (the pricing, billing and payment reads are built ungated, under Account and profile and Legacy web pages) | R7: moves money or changes billing        |
| Account security and identity | `/pub/v2/users/password/reset`, `/pub/v1/users/coparent/email*`, username sync, step-up, social login, `/pub/v1/accesstoken`, `/pub/v1/users/{id}/request-child-password-reset`                                                        | sign-in rule: changes how an account signs in |
| Registration and onboarding   | sign-up steps under `/pub/v1/registrations/*` and `/pub/v1/users/registrations/*` (their two reads are built: `ofw_get_registration`), `/pub/v1/join/*`, fee waiver                                                                                                                                              | sign-in rule and R7: sign-up flows and billing |

## What the HAR captures must settle

1. Query parameters, paging and response types for every `read?` row.
2. Whether any `read?` GET changes anything. The section-views finding makes most of them plain
   reads; the call artifact reads are the ones to watch, and whether `reply-chain` marks an unread
   earlier message read (its tool refuses such a thread, D108).
3. Request bodies for the writes, which the app code shows only in part.
