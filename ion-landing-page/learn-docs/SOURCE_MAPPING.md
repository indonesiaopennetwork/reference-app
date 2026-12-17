# Source mapping

Generated from learn/content. ion-specs release2 (draft), commit d5fc2ba3c9a11f46828b7df47f86825f926ebd62. ONIX behaviour: beckn-onix tag v1.9.0. "reference-app:" means this repository.

## The network and who does what
- Example shown: storefront/select
- README.md
- docs/ION_Developer_Integration_Handbook.md
- releases/release2/schema/core/api/v2.0.0/ion-beckn.yaml
- releases/release2/schema/core/api/v2.0.0/ion-additional.yaml

## Requests, acknowledgements and callbacks
- Example shown: cancellation/on_cancel_rejected
- docs/ION_Transport_and_Signing.md
- releases/release2/schema/core/api/v2.0.0/ion-beckn.yaml
- releases/release2/flows/trade/patterns/storefront/v1/pattern.yaml

## Both apps send and receive
- Example shown: storefront/init
- releases/release2/flows/trade/patterns/storefront/v1/pattern.yaml
- releases/release2/schema/core/api/v2.0.0/ion-beckn.yaml
- docs/ION_Developer_Integration_Handbook.md

## Identifiers, state and duplicates
- Example shown: storefront/on_status_DISPATCHED
- releases/release2/schema/extension/trade/TradePerformanceStates/v1/states.yaml
- releases/release2/flows/trade/patterns/storefront/v1/examples/on_status_DISPATCHED.json
- releases/release2/schema/core/api/v2.0.0/ion-beckn.yaml

## Catalogue publication and crawling
- Example shown: storefront/catalog_publish
- releases/release2/flows/trade/patterns/storefront/v1/examples/catalog_publish.json
- releases/release2/flows/trade/patterns/storefront/v1/pattern.yaml
- docs/ION_Developer_Integration_Handbook.md
- releases/release2/schema/core/api/v2.0.0/ion-beckn.yaml

## Registry, lookup and routing
- Example shown: written for the lesson (illustrative or shortened)
- docs/ION_Transport_and_Signing.md
- docs/ION_Developer_Integration_Handbook.md
- reference-app:config/local-simple-routing-BAPReceiver.yaml
- reference-app:config/local-simple-bap.yaml.example
- reference-app:dedi-onboarding-files/ion-scratch-registry.json

## Digital signatures
- Example shown: written for the lesson (illustrative or shortened)
- docs/ION_Transport_and_Signing.md
- releases/release2/schema/core/api/v2.0.0/ion-beckn.yaml
- beckn-onix v1.9.0: pkg/plugin/implementation/signer/signer.go
- reference-app:discovery-service/internal/signing/signing.go

## JSON-LD: what a field means
- Example shown: storefront/select
- releases/release2/schema/extension/trade/TradeContract/v1/context.jsonld
- releases/release2/schema/extension/trade/TradeContract/v1/vocab.jsonld
- docs/ION_Schema_Style_Guide.md
- releases/release2/schema/core/api/v2.0.0/ion-beckn.yaml

## Schemas and validation
- Example shown: written for the lesson (illustrative or shortened)
- releases/release2/schema/core/api/v2.0.0/ion-beckn.yaml
- releases/release2/rules/README.md
- releases/release2/errors/registry.json
- docs/ION_Developer_Integration_Handbook.md

## Working with ONIX
- Example shown: written for the lesson (illustrative or shortened)
- reference-app:config/local-simple-bap.yaml.example
- reference-app:config/local-simple-routing-BAPCaller.yaml
- reference-app:config/local-simple-routing-BAPReceiver.yaml
- docs/notes/ion-beckn-yaml-vs-beckn-yaml.md
- docs/ION_Developer_Integration_Handbook.md

## Building the buyer side
- Example shown: storefront/init
- releases/release2/flows/trade/patterns/storefront/v1/pattern.yaml
- releases/release2/flows/trade/patterns/storefront/v1/examples/init.json
- releases/release2/flows/trade/variants/cancellation/v1/variant.yaml
- reference-app:bap-application/
- docs/ION_Developer_Integration_Handbook.md

## Building the seller side
- Example shown: storefront/on_select
- releases/release2/flows/trade/patterns/storefront/v1/pattern.yaml
- releases/release2/flows/trade/variants/cancellation/v1/variant.yaml
- releases/release2/flows/trade/patterns/storefront/v1/examples/on_select.json
- reference-app:bpp-application/
- docs/ION_Developer_Integration_Handbook.md

## Cancellation and order changes
- Example shown: cancellation/cancel_partial
- releases/release2/flows/trade/variants/cancellation/v1/variant.yaml
- releases/release2/flows/trade/variants/cancellation/v1/examples/cancel_partial.json
- releases/release2/flows/trade/variants/cancellation/v1/examples/on_cancel_rejected.json
- releases/release2/flows/trade/patterns/storefront/v1/pattern.yaml

## Grievances and reconciliation
- Example shown: storefront/on_reconcile
- releases/release2/flows/trade/patterns/storefront/v1/pattern.yaml
- releases/release2/schema/core/api/v2.0.0/ion-additional.yaml
- releases/release2/schema/common/Grievance/v1/attributes.yaml
- releases/release2/schema/common/Settlement/v1/attributes.yaml

## Testing an integration
- Example shown: written for the lesson (illustrative or shortened)
- docs/ION_Developer_Integration_Handbook.md
- releases/release2/rules/tests/
- CONTRIBUTING.md
- releases/release2/errors/registry.json

## Diagnosing failures
- Example shown: written for the lesson (illustrative or shortened)
- releases/release2/schema/core/api/v2.0.0/ion-beckn.yaml
- releases/release2/errors/README.md
- docs/ION_Transport_and_Signing.md
- docs/ION_Developer_Integration_Handbook.md

## Creating specification content
- Example shown: written for the lesson (illustrative or shortened)
- CONTRIBUTING.md
- docs/ION_Schema_Style_Guide.md
- docs/ION_Schema_Design_Guide.md
- CHANGELOG.md

## Designing for production
- Example shown: written for the lesson (illustrative or shortened)
- releases/channels.yaml
- README.md
- docs/ION_Release_Channel_Policy.md
- docs/ION_Developer_Integration_Handbook.md
- reference-app:TECHNICAL_ARTIFACT.md

## Going live
- Example shown: written for the lesson (illustrative or shortened)
- docs/ION_Developer_Integration_Handbook.md

## Generated data (learn-tools/build_spec_data.py)
| File | From |
|---|---|
| data/schemas.json | schema/core/api/v2.0.0/*.yaml and each pack's attributes.yaml |
| data/contexts.json | each pack's context.jsonld and vocab.jsonld |
| data/examples.json | storefront, cancellation and API examples |
| data/flows.json | storefront pattern.yaml, cancellation variant.yaml, states.yaml |
| data/errors.json | errors/registry.json |
| data/files.json | index of repository files, other releases excluded |
