// Links shown on Resources, in the footer of the skill and in links.md. {repo} and {commit} come from data/meta.json.
export const RESOURCES = [
  ['Specifications', [
    ['ION specifications (pinned)', '{repo}/tree/{commit}', 'The commit these pages describe.'],
    ['Storefront flow', '{repo}/tree/{commit}/releases/release2/flows/trade/patterns/storefront/v1', 'Message order, required fields and examples for a standard purchase.'],
    ['API definition', '{repo}/blob/{commit}/releases/release2/schema/core/api/v2.0.0/ion-beckn.yaml', 'Every Beckn action and its envelope. Reconciliation is in ion-additional.yaml beside it.'],
    ['Developer Integration Handbook', '{repo}/blob/{commit}/docs/ION_Developer_Integration_Handbook.md', 'ION’s own integration guide.'],
    ['Schema browser', 'https://schema.ion.id/', 'Browse schemas and attributes.']]],
  ['Reference apps', [
    ['Try the demo', 'https://demo.ion.id/', 'Run a test order across the buyer and seller apps.'],
    ['Reference app source', 'https://github.com/indonesiaopennetwork/reference-app', 'Both apps, the ONIX configuration and Docker Compose.'],
    ['API reference', 'https://github.com/indonesiaopennetwork/reference-app/tree/main/docs/api', 'OpenAPI files for the buyer and seller backends.'],
    ['Postman collections', 'https://github.com/indonesiaopennetwork/reference-app/tree/main/Postman2Onix', 'Ready requests for both apps.']]],
  ['Tools and help', [
    ['DevLabs', 'https://devlabs.ion.id/', 'Developer guides and the sandbox where you build and validate your integration.'],
    ['ION Central', 'https://central.ion.id/', 'Onboarding your organisation.'],
    ['Ask VIONA', 'https://viona.ion.id/', 'Questions about ION.'],
    ['Email', 'mailto:halo@ion.id', 'halo@ion.id']]]
];
export const fill = (url, meta) => url.replace('{repo}', meta.repo).replace('{commit}', meta.commit);
