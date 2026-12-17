# Learn ION: review notes

17 December 2026. Built against ion-specs `release2` (draft) at commit d5fc2ba and beckn-onix v1.9.0.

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
| 12 | demo.ion.id gives a return as an example of `/update`; Release 2 has no reviewed returns flow | Flagged in Troubleshooting and the skill; the demo page is not changed |

## Repository examples that fail the partial validator
8 of 57: two `catalog_publish_*` examples miss many flow-required fields; six self-pickup, bundle, coupon and delivery-speed examples lack `offer.provider.descriptor`. Some others have non-UUID IDs, reported as warnings.

## What differs from the brief
- The buyer and seller apps behind the login are unchanged. "Learn this" links sit on the demo page's full-flow steps. Message inspection happens in the transaction lab, on repository examples, not on live orders from the apps.
- Learn ION is a section at `/learn/` with its own routes, because the demo page is one static file.
- Lessons are in English only. The demo page's new labels are translated.
- Only the ION specifications and ONIX source were used. No Beckn core repository. `ion-specs-main.zip` was not attached, so the GitHub repository was used.
- Release 2 has no reviewed substitution, returns or RTO flow, so none is simulated.

## Limits
- The payload validator is partial (no policy rules, formats only warn). It agrees with Python jsonschema on the 57 examples; that says nothing about conformance.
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
