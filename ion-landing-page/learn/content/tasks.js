// Payload, transaction and specification tasks.
export const PAYLOAD_TASKS = [
  { id: 'missing-field', title: 'Find a missing required field', example: 'storefront/init', expect: 'The payload passes the check, with a billing address that includes a country on the BUYER participant.',
    brief: 'This /init cannot be fulfilled. Find what is missing and restore it with a plausible value.',
    break: p => { delete p.message.contract.participants.find(x => x.participantAttributes?.role === 'BUYER').participantAttributes.billingAddress; },
    goal: p => !!p.message?.contract?.participants?.find(x => x.participantAttributes?.role === 'BUYER')?.participantAttributes?.billingAddress?.addressCountry },
  { id: 'bad-enum', title: 'Fix a value outside the enum', example: 'storefront/on_init', expect: 'The payload passes the check, with a permitted settlement status.',
    brief: 'This /on_init is refused. One status value is not permitted.',
    break: p => { p.message.contract.settlements[0].status = 'PENDING'; },
    goal: p => ['DRAFT', 'COMMITTED'].includes(p.message?.contract?.settlements?.[0]?.status) },
  { id: 'wrong-total', title: 'Fix a quote that does not add up', example: 'storefront/on_select', expect: 'The total equals the sum of the breakup lines, and the breakup lines are unchanged.',
    brief: 'Every field has the right type, yet this quote is wrong. Keep the breakup lines; fix the figure that disagrees.',
    break: p => { p.message.contract.consideration[0].considerationAttributes.totalAmount = 89000; },
    goal: p => p.message?.contract?.consideration?.[0]?.considerationAttributes?.totalAmount === 98790 }
];

export const TXN_TASKS = [
  { id: 'business-response', title: 'Identify the business response', q: 'You send /confirm. Which of these is the business response?', o: ['The HTTP 200 ACK', 'The /on_confirm callback', 'The Registry lookup'], a: 1, why: 'The ACK is receipt only.' },
  { id: 'match-callback', title: 'Match a callback to its request', q: 'A callback arrives with action on_init and messageId 65c35bd6-… . Which earlier request does it answer?', o: ['/select with messageId db5a887e-…', '/init with messageId 65c35bd6-…', '/confirm with messageId d577c44a-…'], a: 1, why: 'Same messageId, and the action is on_ plus the request action.' },
  { id: 'cancel-partial', title: 'Read a partial cancellation', flow: 'cancel-partial', q: 'After the partial cancellation, what is the contract status?', o: ['CANCELLED', 'ACTIVE', 'DRAFT'], a: 1, why: 'Only the cancelled commitments close.' },
  { id: 'grievance', title: 'Follow a grievance', flow: 'grievance', q: 'At which point has money moved?', o: ['When the resolution is accepted', 'Not through these messages: the refund runs through settlement', 'When the grievance is opened'], a: 1, why: 'The flow says agreeing a resolution moves no money.' }
];

export const SPEC_FIND = [
  { q: 'API definition that contains /confirm', a: ['releases/release2/schema/core/api/v2.0.0/ion-beckn.yaml'], search: 'ion-beckn' },
  { q: 'Schema of the payment block sent in confirm (IONPayment)', a: ['releases/release2/schema/common/Payment/v1/attributes.yaml', 'releases/release2/schema/common/Payment/v1/schema.json'], search: 'common/Payment' },
  { q: 'JSON-LD context for the delivery block (IONTradePerformance)', a: ['releases/release2/schema/extension/trade/TradePerformance/v1/context.jsonld'], search: 'TradePerformance context' },
  { q: 'Example request', a: ['releases/release2/flows/trade/patterns/storefront/v1/examples/confirm.json'], search: 'storefront examples confirm' },
  { q: 'Example callback', a: ['releases/release2/flows/trade/patterns/storefront/v1/examples/on_confirm.json'], search: 'storefront examples on_confirm' },
  { q: 'Business flow listing the required fields', a: ['releases/release2/flows/trade/patterns/storefront/v1/pattern.yaml'], search: 'storefront pattern' }
];

export const SPEC_BREAKING = { q: 'You are reviewing a pull request against IONTradePerformance. Which changes would break existing integrations? Select all.',
  o: ['Add optional handoverPoint', 'Add handoverPoint to required', 'Rename trackingUrl to trackingLink', 'Improve the description of serviceLevel', 'Remove SELF_PICKUP from supportedPerformanceModes values'],
  a: [1, 2, 4], why: 'New requirements, renames and removed values make existing valid messages or parsers fail.' };

export const SPEC_WORKED = {
  type: 'ion:IONTradePerformance', field: 'handoverPoint', pack: 'releases/release2/schema/extension/trade/TradePerformance/v1',
  values: ['RECIPIENT', 'SECURITY_POST', 'RECEPTION'],
  schema: `{
  "type": "string",
  "description": ""
}`,
  context: `{ "handoverPoint": "" }`,
  vocab: `{ "@id": "ion:handoverPoint", "@type": "rdf:Property", "rdfs:label": "handoverPoint", "rdfs:comment": "" }`,
  example: `"SECURITY_POST"`,
  solution: {
    schema: `{
  "type": "string",
  "enum": ["RECIPIENT", "SECURITY_POST", "RECEPTION"],
  "description": "Where the buyer asks the parcel to be handed over."
}`,
    context: `{ "handoverPoint": "ion:handoverPoint" }`,
    vocab: `{ "@id": "ion:handoverPoint", "@type": "rdf:Property", "rdfs:label": "handoverPoint", "rdfs:comment": "Where the buyer asks the parcel to be handed over." }`,
    example: `"SECURITY_POST"` }
};
