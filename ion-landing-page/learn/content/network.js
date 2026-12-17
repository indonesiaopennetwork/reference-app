// "How ION works": the APIs by stage. Paths are checked against the API files by learn-tests/sources.mjs.
export const APIS = [
  ['Publish and find', [['/catalog/publish', 'A seller publishes its catalogue. Buyer apps find it by crawling published catalogues.']]],
  ['Order', [['/select', 'Choose items and get a quote.'], ['/init', 'Give delivery and payment details; get final terms.'], ['/confirm', 'Create the order.']]],
  ['Fulfil', [['/status', 'Ask for the current state.'], ['/track', 'Ask how to follow the delivery.']]],
  ['Change or end', [['/update', 'Change part of an order.'], ['/cancel', 'Cancel an order.'], ['/rate', 'Rate a completed order.']]],
  ['Settle and resolve', [['/reconcile', 'Agree the settlement figures. ION’s own endpoint.'], ['/support', 'Raise and resolve a grievance.']]]
];
// Where the specification and the public material do not line up. Shown to learners and put in the skill.
export const KNOWN_ISSUES = [
  ['Signature digest label', 'The signing document and ion-beckn.yaml say BLAKE2b-512=. ONIX 1.9.0 signs and verifies BLAKE-512=. These lessons follow ONIX.'],
  ['keyId format', 'The signing document and ONIX 1.9.0 write it differently. Check what your adapter sends.'],
  ['Registry address', 'The signing document and the reference configuration name different registries.'],
  ['/raise endpoints', 'The signing document lists /raise endpoints that are in neither API file. Grievances use /support.'],
  ['Order state field', 'pattern.yaml and states.yaml say status.descriptor.code; the API schema and examples use status.code.'],
  ['Required context fields', 'pattern.yaml requires context.domain and context.location.city.code; the Context schema defines neither.'],
  ['Discovery', 'pattern.yaml still shows a catalogue service pushing /on_discover, and the API files still define search and on_publish. These lessons teach publish and crawl.'],
  ['Meaning of BPP', 'pattern.yaml expands BPP as “Buyer Price Provider”. BPP is the Beckn Provider Platform, on the seller side.'],
  ['Returns', 'demo.ion.id gives a return as an example of /update. Release 2 has no reviewed returns flow, so none is taught here.']
];
