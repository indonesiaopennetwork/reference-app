# Learn ION: review notes

17 December 2026. Built against ion-specs `release2` (draft) at commit 959cd79 and beckn-onix v1.9.0.

## Decide before publishing
1. **Release.** The lessons teach Release 2, which is a draft. Release 1 is the current published release. The reference app's ONIX configuration still loads Release 1 schemas.
2. **Technical review.** Nobody but the author has reviewed the lesson text. Someone who owns the specs should read the signing, registry and ONIX lessons first.

3. **Newly written, unreviewed.** The "Going live" lesson (from the developer handbook), the "I already have an app" mapping, the five refresher topics, the troubleshooting page, the "How it works" page and the rules in SKILL.md.

## Navigation
The first screen offers Learn (Understand ION tech, Find a topic, Explore the ION repository) and Build (buyer app, seller app). This replaces the eight goal paths and their final challenges; lab tasks now sit inside the build steps.

Added: header search, How it works (diagrams drawn from pattern.yaml), Troubleshooting, Resources, the skill download, Copy buttons, prerequisites, on-page jumps and previous/next on lessons. All earlier routes still work.

Learn ION uses the demo page's header and footer, with the same EN/ID choice. Only those are translated; lessons are in English, and a line says so in Indonesian mode.

The header switches to the Menu button below 1181 px on both pages (was 781 px): with the added Learn ION link it overflowed at narrower widths.

The demo's green Join ION button (white on #00A651) is below WCAG AA contrast. It is kept identical and left out of the automated check.

## Reading times
Words on the page divided by 200 a minute, rounded up (`learn/content/reading.js`). Totals are rounded to the nearest five. They have not been checked against real readers and exclude exercises.

## Update to 959cd79 (from d5fc2ba)
Changed:
- Examples moved to `examples/release2/` (ion-specs 8262f7e, af3372c). Paths, data and links follow.
- The Storefront examples are now a ceramic mug, not a pizza. The seller coding lab uses the new resource id.
- Reconciliation is propose, respond, final; the seller side starts with `on_reconcile` (`schema/core/README.md`, "Settlement reconciliation"). The lab and lesson follow the seller-initiated sequence.
- Delivery attempt states added to `states.yaml`; the contract completes only when all performances and commitments are final. One sentence each in the state lesson.
- The known issue about returns was removed: `storefront/v1/return/README.md` describes "an alternative normal return after successful delivery".

Not reflected (needs a decision):
- New pattern files for online food delivery and quick commerce.
- Simulations or lessons for return, substitution and buyer-initiated reconciliation.
- Pickup and return inspection states, new error codes ION-A3008 to A3012, grievance categories, handover attempts, delay events, performance purpose, cost-plus commercial model.

## Where the sources disagree
| # | Issue | What the lessons do |
|---|---|---|
| 1 | Digest line: ION signing doc and ion-beckn.yaml say `BLAKE2b-512=`; ONIX 1.9.0 signs and verifies `BLAKE-512=` (the RequestDigest pattern also uses `BLAKE-512=`) | Teach ONIX behaviour and warn |
| 2 | `keyId`: doc says `namespace/registry/record\|ed25519`; ONIX 1.9.0 uses `subscriber\|keyId\|ed25519` | State both |
| 3 | Registry URL: doc says registry.ion.id; reference config uses fabric.nfh.global | State both |
| 4 | Signing doc lists `/raise*` endpoints that are in neither API file, and ION-1001/1002/8xxx codes absent from the Release 2 registry | Endpoints not taught; codes flagged |
| 5 | Performance state: pattern.yaml and states.yaml say `status.descriptor.code`; API schema and examples use `status.code` | Follow schema |
| 6 | pattern.yaml requires `context.domain` and `context.location.city.code`; the Context schema defines neither | Validator skips them |
| 7 | Latest cancellation point: pattern.yaml says on_status DISPATCHED; the variant says any time before a terminal state | State both |
| 8 | API files still define search, on_publish and central catalogue endpoints that ION's position retires | Teach ION's position |
| 9 | Grievance examples reuse one messageId although the flow says unsolicited events take a new one | Noted in the transaction lab |
| 10 | pattern.yaml expands BPP as “Buyer Price Provider” | Fix in ion-specs; lessons say Beckn Provider Platform |
| 11 | pattern.yaml still has a catalogue service pushing `on_discover` | Teach publish and crawl |

## Repository examples that fail the partial validator
4 of 58: two `catalog_publish_*` examples miss many flow-required fields, and the bundle and coupon `on_select` examples miss two. Some others have non-UUID IDs, reported as warnings.

## What differs from the brief
- The buyer and seller apps behind the login are unchanged. "Learn this" links sit on the demo page's full-flow steps. Message inspection happens in the transaction lab, on repository examples, not on live orders from the apps.
- Learn ION is a section at `/learn/` with its own routes, because the demo page is one static file.
- Lessons are in English only. The demo page's new labels are translated.
- Only the ION specifications and ONIX source were used. No Beckn core repository. `ion-specs-main.zip` was not attached, so the GitHub repository was used.
- Return and substitution examples exist but are not simulated. There are no return-to-origin examples.

## Limits
- The payload validator is partial (no policy rules, formats only warn). It agrees with Python jsonschema on the 58 examples; that says nothing about conformance.
- Acknowledgements, routing and signatures in the labs are simulated.
- Progress is per browser and can be cleared by the user. It is not evidence of competence.
- The coding-lab worker blocks ordinary network calls but is not a security sandbox. It runs only the learner's own code.

## Tested
- Browser checks (`e2e.py`): routes, exercises, progress, labs, search, deep links from the demo, Indonesian labels, no sideways scroll at 360 to 1360 px.
- `design.py`: axe-core (WCAG 2 A/AA and best practice) on 20 routes at 1280 and 390 px; Copy puts the exact code on the clipboard; keyboard to search, start and menu; mobile navigation; the downloaded ZIP opens, its relative links resolve, and it holds no keys or env files.
- Coding labs, validator cross-check, cited files and API paths.
- Header and footer text is the same on `/` and `/learn/` in both languages, and the header fits from 360 to 1280 px.
- Cloud nginx template for `/`, `/learn`, `/learn/` and assets, against a local stand-in (16 December; template unchanged since).

The five outside "Read more" pages were opened on 17 December 2026; they can change.

## Not tested
- Docker build, the GitHub workflow, `task` upload, real Cloud Run and GCS.
- Firefox, Safari, real phones, screen readers, a full manual keyboard walk-through.
- How the brand web fonts render: the test browser could not load Google Fonts.
- The skill inside any particular coding agent.
- Nothing was run against a live ONIX, registry or ION testnet. No conformance tests.
