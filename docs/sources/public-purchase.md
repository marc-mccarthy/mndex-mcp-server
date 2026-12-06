# Public Purchase

Created: 2026-12-06 · Last updated: 2026-12-06

Public Purchase (publicpurchase.com, Periscope Holdings) is an e-procurement site where agencies post
solicitations and bid documents. Anoka County shares its solicitation documents there
(`https://publicpurchase.com/gems/anokacounty,mn/buyer/public/home`); other Minnesota agencies may too.
Registry entry: `public-purchase`.

## Terms

[User Agreement](https://www.publicpurchase.com/gems/help/vendor/terms_agreement.html), 1.6 No Disruption to Our
Site or Services: "You will not use any robot, spider, other automatic device, or manual process to monitor, copy
or reproduce our web pages or the content contained herein without our prior express written permission".

Same agreement, 1.3 Scope of Use for View Only Users: "(b) You shall limit information from the Site that You
provide to other parties to (i) the name of the agency ... (ii) the name of the Solicitation; (iii) a description
of the Solicitation; (iv) bid documents with watermark (v) and the last day on which an agency will accept a
response", "(d) You shall credit Public Purchase as the source", "(e) You shall not charge others a fee to access
or receive notices regarding information about bids ... that You obtain from our Site" and "(f) You are not a
competitor of Public Purchase".

Result: `automation_allowed: no`, `status: needs-human` (HARD RULE 2). Discovery fetched only the user agreement
(and robots.txt, which redirects); no agency page was fetched or captured.

## Legal routes

- Written permission or a data license from Public Purchase; its terms also bar charging others for bid notices
  taken from the site, which matters for the paid alerts tier.
- The agencies' own pages: Anoka County lists every solicitation on its site (`docs/sources/anoka-county-bids.md`).

## Known agencies

| Agency       | Public page                                                        |
| ------------ | ------------------------------------------------------------------ |
| Anoka County | `https://publicpurchase.com/gems/anokacounty,mn/buyer/public/home` |

Discovery adds an agency here when a county, city or district bid page points to Public Purchase.
