# Department of Commerce Licenses

Created: 2026-12-07 · Last updated: 2026-12-07

The Minnesota Department of Commerce licenses real estate agents and companies, appraisers, insurance producers,
debt collectors, abstracters, athlete agents, bullion dealers and copper sellers. Its public lookups run on
Vertafore systems: the Sircon Minnesota License Inquiry Service and the older PULSE portal. Registry entry:
`commerce-licenses`.

Result: `cost_model: non-commercial-only`, `automation_allowed: no`, `status: needs-human`. Out of scope for the
free version.

## Endpoints

- `https://www.sircon.com/ComplianceExpress/Inquiry/consumerInquiry.do?nonSscrb=Y`: the Minnesota License Inquiry
  Service, one license at a time. The
  [Sircon Minnesota page](https://www.sircon.com/landingPages/states/minnesota/otherBiz/content.jsp) says it verifies
  "the license of an abstracter, athlete agent, bullion dealer/representative, copper seller, or debt collector".
  Never fetched.
- `https://www.pulseportal.com/`: the former PULSE portal, now a Vertafore page whose links all go to the Sircon page
  above. Captured once by `pnpm capture` (`captures/commerce-licenses/`) before the terms were read.

## Terms

[Vertafore Terms of Use](https://www.vertafore.com/terms-of-use) (cover sircon.com; last updated 2020-09-16):

- "The Terms permit you to use the Website for your personal, non-commercial use only."
- "You must not use the Content to construct any kind of database without the prior express written permission of
  Vertafore."
- "Vertafore has the right to monitor your usage on the Website and take appropriate legal action".

MNdex is sold and is a database, so the lookups cannot be used. Commerce's own pages on mn.gov answer automated
clients with a ShieldSquare captcha (see [mn-licensing-boards](mn-licensing-boards.md)).

## Owner's route

Ask the Commerce Licensing Unit (licensing.commerce@state.mn.us, 651-539-1599) whether it publishes or sells a
licensee list for real estate, appraisers and insurance producers, and on what terms; or ask Vertafore for written
permission.
