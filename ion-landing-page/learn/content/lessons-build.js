const R = 'releases/release2';
const SF = `${R}/flows/trade/patterns/storefront/v1`;
const CX = `${R}/flows/trade/variants/cancellation/v1`;
const API = `${R}/schema/core/api/v2.0.0/ion-beckn.yaml`;
const ADD = `${R}/schema/core/api/v2.0.0/ion-additional.yaml`;
const PK = `${R}/schema/extension/trade`;
const HB = 'docs/ION_Developer_Integration_Handbook.md';
const RA = 'reference-app:';

export default [
{
  id: 'jsonld', title: 'JSON-LD: what a field means', minutes: 14,
  summary: 'From plain JSON to @context, @type and shared vocabulary.',
  simple: `<p>In plain JSON, <code>"status"</code> could mean anything. JSON-LD attaches a dictionary to the data so every participant reads the same meaning.</p>`,
  why: `<p>ION adds Indonesian and sector-specific fields to the common protocol without breaking it. JSON-LD says which dictionary those fields come from.</p>`,
  technical: `<p>Start with ordinary JSON:</p><pre><code>{ "performanceMode": "DELIVERY" }</code></pre><p>Add a type and a dictionary:</p>
<pre><code>{
  "@context": "https://schema.ion.id/release2/schema/extension/trade/TradePerformance/v1/context.jsonld",
  "@type": "ion:IONTradePerformance",
  "performanceMode": "DELIVERY"
}</code></pre>
<table><tr><th>Word</th><th>Meaning</th></tr>
<tr><td><code>@context</code></td><td>Where short names are defined.</td></tr>
<tr><td><code>@type</code></td><td>What kind of thing this object is.</td></tr>
<tr><td><code>@id</code></td><td>Inside a context: the full identifier a term stands for. In data it can name a particular thing.</td></tr>
<tr><td>Term</td><td>A short name such as <code>performanceMode</code>.</td></tr>
<tr><td>IRI</td><td>A globally unique identifier, usually a URL.</td></tr>
<tr><td>Vocabulary</td><td><code>vocab.jsonld</code>: the written definition of each IRI.</td></tr>
<tr><td>Core object</td><td>A protocol object such as Contract or Performance.</td></tr>
<tr><td>ION extension</td><td>A typed block inside it, such as <code>performanceAttributes</code>.</td></tr></table>
<p class="warn"><code>context</code> and <code>@context</code> are unrelated. <code>context</code> is the protocol envelope: action, IDs, addresses, time. <code>@context</code> is the JSON-LD dictionary inside a data object.</p>
<p>A message can be valid JSON and still wrong three ways: it can break the <b>schema</b> (a missing required field), break a <b>flow or business rule</b> (prices that do not add up), or be refused by the <b>seller's own logic</b> (out of stock). JSON-LD gives meaning; it does not validate.</p>
<div data-widget="jsonld"></div>`,
  example: { ex: 'storefront/select', pick: 'message.contract.performance.0.performanceAttributes', caption: 'An ION extension block in a real example.' },
  developer: ['Send @context and @type on every attributes object.', 'Use the release-qualified URL of the release you implement.', 'Do not invent fields under an ion: type.'],
  infrastructure: ['ONIX extended schema validation reads @context and @type to pick the schema for each block, from domains you allow.'],
  mistakes: ['Mixing release1 and release2 context URLs in one integration.', 'Assuming a matching @context means the data is valid.', 'Editing the protocol context and calling it JSON-LD.'],
  advanced: `<p>Contexts use <code>@protected: true</code>, so a later context cannot silently redefine a term.</p>`,
  exercise: { type: 'match', prompt: 'context or @context?', options: ['context', '@context'], items: [['Carries transactionId', 0, 'Protocol envelope.'], ['Says what performanceMode means', 1, 'JSON-LD dictionary.'], ['Carries bapUri', 0, 'Protocol envelope.'], ['Sits beside @type', 1, 'They describe one data block.']] },
  check: [
    { q: 'In TradeContract context, what does "quoteReference": "rcca:quoteReference" do?', o: ['Makes the field required', 'Maps the short name to an identifier in the Beckn RetailContract vocabulary', 'Sets a default value'], a: 1, why: 'rcca expands to https://schema.beckn.io/RetailContract#.' },
    { q: 'Which file defines what an IRI means in words?', o: ['context.jsonld', 'vocab.jsonld', 'renderer.json'], a: 1, why: 'The context maps names; the vocabulary describes them.' },
    { q: 'Valid JSON with a correct @context is…', o: ['always valid ION', 'possibly still failing schema or business rules'], a: 1, why: 'Meaning and validity are separate checks.' }],
  sources: [`${PK}/TradeContract/v1/context.jsonld`, `${PK}/TradeContract/v1/vocab.jsonld`, 'docs/ION_Schema_Style_Guide.md', API]
},
{
  id: 'validation', title: 'Schemas and validation', minutes: 12,
  summary: 'Which file checks which part of a message, and how to read an error.',
  simple: `<p>A schema is a written rule for the shape of data: which fields exist, their types, and which are required.</p>`,
  why: `<p>Catching a wrong field before sending is far cheaper than debugging a rejection from another company.</p>`,
  technical: `<table><tr><th>Layer</th><th>File</th><th>Example failure</th></tr>
<tr><td>Envelope for the action</td><td><code>ion-beckn.yaml</code> or <code>ion-additional.yaml</code></td><td>action is not the endpoint's action</td></tr>
<tr><td>Attribute blocks</td><td>each pack's <code>attributes.yaml</code> (mirrored in <code>schema.json</code>)</td><td>performanceMode outside the enum</td></tr>
<tr><td>Flow requirements</td><td><code>pattern.yaml</code>, <code>variant.yaml</code></td><td>init without a billing address</td></tr>
<tr><td>Business rules</td><td><code>rules/rego</code> (Release 2 draft)</td><td>PAID settlement without paidAt</td></tr>
<tr><td>Your own logic</td><td>your application</td><td>item sold out</td></tr></table>
<p>Read an error as: <b>where</b> (the path, such as <code>$.message.contract.id</code>), <b>which rule</b> (required, type, enum, additionalProperties) and <b>which file</b> it came from. Fix the first envelope error before the rest.</p>
<p>Open a payload in the <a href="#/lab/payload">payload lab</a> and break it.</p>`,
  example: { code: `// ILLUSTRATIVE validator output
$.message.contract.settlements[0].status   must be one of: DRAFT, COMMITTED, COMPLETE` },
  developer: ['Validate outbound messages in your tests.', 'Pin the release you validate against.', 'Test invalid messages, not only good ones.'],
  infrastructure: ['ONIX validateSchema step. Policy checking runs only if you configure it.'],
  mistakes: ['Expecting schema validation to check stock or arithmetic.', 'Assuming unknown fields are rejected everywhere. Many packs allow additional properties.', 'Copying an example without checking it against the schema.'],
  advanced: `<p>Some repository examples do not pass validation as published, for example non-UUID <code>messageId</code> values such as <code>msg-…</code>. Treat schemas as the authority and examples as illustrations. The payload lab shows each issue.</p>`,
  exercise: { type: 'match', prompt: 'Which layer catches it?', options: ['Schema', 'Flow or business rule', 'Your application'], items: [['quantity is the text "two"', 0, 'Wrong type.'], ['totalAmount does not equal the breakup', 1, 'A cross-field rule.'], ['The last pizza was just sold', 2, 'Only your inventory knows.'], ['Contract status code is "PAID"', 0, 'Not in the enum.']] },
  check: [
    { q: 'Where is the select request body defined?', o: ['ion-beckn.yaml', 'context.jsonld', 'states.yaml'], a: 0, why: 'The API file defines each action’s envelope.' },
    { q: 'Passing schema validation proves…', o: ['the order will succeed', 'the shape is acceptable', 'ION conformance'], a: 1, why: 'Shape only.' },
    { q: 'Which business-rule technology does Release 2 draft use?', o: ['Rego, run by OPA', 'SQL triggers', 'Excel'], a: 0, why: 'rules/rego, evaluated by the ONIX policy checker when configured.' }],
  lab: 'code:validate',
  sources: [API, `${R}/rules/README.md`, `${R}/errors/registry.json`, HB]
},
{
  id: 'onix', title: 'Working with ONIX', minutes: 15,
  summary: 'What the adapter does, how your app talks to it, and what stays yours.',
  simple: `<p>ONIX is a program you run beside your app. Your app speaks plain JSON to it. It handles the network formalities.</p>`,
  why: `<p>You write business code instead of cryptography and routing.</p>`,
  technical: `<pre><code>your app → ONIX caller  → (signed) → other side's ONIX receiver → their app
your app ← ONIX receiver ← (signed) ← other side's ONIX caller   ← their app</code></pre>
<p>The reference buyer adapter has two modules. These settings are from the repository:</p>
<table><tr><th>Module</th><th>Path</th><th>Steps in order</th></tr>
<tr><td><code>bapTxnReceiver</code></td><td><code>/bap/receiver/</code></td><td>validateSign, addRoute, validateSchema, signAck</td></tr>
<tr><td><code>bapTxnCaller</code></td><td><code>/bap/caller/</code></td><td>addRoute, sign, storePayload, validateSchema, validateAckSign</td></tr></table>
<p>Routing is a separate YAML file:</p>
<pre><code># reference-app: config/local-simple-routing-BAPCaller.yaml (shortened)
routingRules:
  - version: "2.0.0"
    targetType: "bpp"      # send to context.bppUri
    endpoints: [select, init, confirm, status, cancel, update, rate, support, reconcile, on_reconcile]</code></pre>
<table><tr><th>Function</th><th>Configured by</th></tr>
<tr><td>Routing</td><td><code>router</code> plugin, <code>routingConfig</code></td></tr>
<tr><td>Signing and verification</td><td><code>signer</code>, <code>signValidator</code>, <code>keyManager</code></td></tr>
<tr><td>Registry</td><td><code>registry: dediregistry</code></td></tr>
<tr><td>Validation</td><td><code>schemaValidator: schemav2validator</code> with <code>location</code>, <code>auxiliaryLocations</code>, <code>extendedSchema_*</code></td></tr>
<tr><td>Logging</td><td><code>log.contextKeys: transaction_id, message_id, …</code></td></tr></table>
<p class="warn">The reference app's sample configuration points schema validation at <b>release1</b>. To test Release 2 behaviour, the URLs and <code>extendedSchema_allowedDomains</code> must be checked and changed deliberately.</p>
<p>Troubleshoot in this order: did your app reach ONIX, did routing pick the right target, did signing or verification pass, did schema validation pass, did the other app answer. Try the <a href="#/lab/code/routing">routing lab</a> and the <a href="#/lab/code/signature">signature lab</a>.</p>`,
  example: { code: `# reference-app: docker-compose.yml — the buyer backend's outbound address
ADAPTER_URL: http://onix-bap:8081/bap/caller` },
  developer: ['Call your caller module; receive on the webhook named in your receiver routing file.', 'Keep order state, business rules, retries, user interface and data protection.', 'Protect the caller endpoint. Anyone who can reach it can send as you.'],
  infrastructure: ['Signing, verification, ACK, schema validation, routing, registry lookup, telemetry.'],
  mistakes: ['Exposing /bap/caller to the internet.', 'Putting your app’s own URL in bapUri instead of the ONIX receiver.', 'Editing generated config files that a script overwrites.'],
  advanced: `<p>In the reference app, <code>scripts/render-onix-config.sh</code> renders <code>config/local-simple-bap.yaml</code> from a template and <code>.env</code>. Change the source, not the output. The payload store keeps request signatures for 24 hours so callbacks can be chained to them.</p>`,
  exercise: { type: 'order', prompt: 'Order the receiver steps of the reference configuration.', items: ['validateSign', 'addRoute', 'validateSchema', 'signAck'], why: 'Nothing is processed before the sender is verified; the ACK is signed at the end.' },
  check: [
    { q: 'Your app wants to send /select. Where does it post?', o: ['context.bppUri directly', 'Your ONIX caller', 'The Registry'], a: 1, why: 'The caller signs and routes it.' },
    { q: '"endpoint is not supported … in routing config" means…', o: ['Signature failed', 'No routing rule lists that action for that version', 'Schema failed'], a: 1, why: 'Add the endpoint to the correct rule.' },
    { q: 'Which is not ONIX’s job?', o: ['Signing', 'Deciding refunds', 'Schema validation'], a: 1, why: 'Business decisions are yours.' }],
  lab: 'code:routing',
  sources: [`${RA}config/local-simple-bap.yaml.example`, `${RA}config/local-simple-routing-BAPCaller.yaml`, `${RA}config/local-simple-routing-BAPReceiver.yaml`, 'docs/notes/ion-beckn-yaml-vs-beckn-yaml.md', HB]
},
{
  id: 'buyer', title: 'Building the buyer side', minutes: 16,
  summary: 'Discovery, quote, checkout, confirmation and everything after.',
  simple: `<p>A buyer app turns a shopper's choices into network messages and turns the answers back into screens.</p>`,
  why: `<p>The shopper blames the buyer app when an order goes quiet.</p>`,
  technical: `<table><tr><th>Step</th><th>You send</th><th>You must handle</th></tr>
<tr><td>Find</td><td>nothing: crawl and index catalogues</td><td>stale and withdrawn offers</td></tr>
<tr><td>Quote</td><td>/select: offer, resources, quantities, area</td><td>price, tax, delivery options and SLA in /on_select</td></tr>
<tr><td>Checkout</td><td>/init: buyer, address, mode, payment method</td><td>final amount and payment instructions such as a QRIS string</td></tr>
<tr><td>Commit</td><td>/confirm: with payment status and paidAt</td><td>contract ID and performance ID</td></tr>
<tr><td>Follow</td><td>/status, /track</td><td>pushed on_status with the full contract</td></tr>
<tr><td>Change</td><td>/cancel, /update (with context.try to preview)</td><td>refusals as errors, new totals and refunds</td></tr></table>
<p>{ION} Each <code>on_status</code> carries the whole contract, not only what changed. {REC} Replace your stored snapshot after checking the state move.</p>
<p><b>Bringing an existing app.</b> {REC} Keep your screens and order system. Add an adaptor layer that maps your cart and order objects to ION messages, and a callback endpoint that maps back. Do not let network payloads become your internal database schema.</p>
<p><b>Starting from scratch.</b> {REC} Fork the reference buyer (<code>bap-application/</code>, <code>bap-frontend/</code>, <code>onix-bap/</code>), run it with Docker Compose, then replace parts.</p>`,
  example: { ex: 'storefront/init', pick: 'message.contract.settlements.0', caption: 'The buyer declares how payment will be made.' },
  developer: ['Callback endpoint, state store, mapping layer, payment integration with a licensed provider, grievance intake, settlement agreement.'],
  infrastructure: ['ONIX buyer adapter and Registry.'],
  mistakes: ['Computing your own total instead of using the seller’s quote.', 'Losing the callback when the shopper closes the app.', 'Sending NPWP or NIK for a consumer buyer. The flow says a consumer sends none.'],
  advanced: `<p>{ION} If offers carry a buyer finder fee, the seller computes <code>buyerFinderFee.feeAmount</code> and the BAP may declare its account in <code>settlementAccounts</code>.</p>`,
  exercise: { type: 'multi', prompt: 'Which does the flow require in /init? Select all.', options: ['Buyer name and telephone', 'Billing address', 'Performance mode', 'Contract ID', 'Payment method and amount'], answers: [0, 1, 2, 4], why: 'There is no contract ID yet: the seller creates it at /on_confirm.' },
  check: [
    { q: 'When do you show the order as confirmed?', o: ['After /confirm returns ACK', 'After a successful /on_confirm', 'After payment alone'], a: 1, why: 'Only the callback says the order exists.' },
    { q: 'What does context.try: true on /cancel do?', o: ['Retries it', 'Previews the outcome without changing anything', 'Forces cancellation'], a: 1, why: 'Preview, then commit.' },
    { q: 'A delivery quote offers two speeds. How do you choose?', o: ['By the performance id in /init', 'By editing the price'], a: 0, why: 'Alternative performances have their own id and serviceLevel.' }],
  lab: 'code:buyer',
  sources: [`${SF}/pattern.yaml`, 'examples/release2/flows/trade/patterns/storefront/v1/init.json', `${CX}/variant.yaml`, `${RA}bap-application/`, HB]
},
{
  id: 'seller', title: 'Building the seller side', minutes: 16,
  summary: 'Catalogue, incoming requests, business rules, callbacks and order changes.',
  simple: `<p>A seller app answers questions from buyer apps with your real catalogue, stock, prices and fulfilment.</p>`,
  why: `<p>What you send becomes the terms of the order, including the price and policies you will be held to.</p>`,
  technical: `<table><tr><th>You receive</th><th>Check</th><th>You send</th></tr>
<tr><td>/select</td><td>offer exists, in stock, serviceable</td><td>/on_select with breakup, total, modes, SLA; or error</td></tr>
<tr><td>/init</td><td>address, mode, payment method</td><td>/on_init with final quote and payment details</td></tr>
<tr><td>/confirm</td><td>quote still valid, payment status</td><td>/on_confirm with contract ID, performance, status</td></tr>
<tr><td>(warehouse events)</td><td>allowed state move</td><td>on_status</td></tr>
<tr><td>/cancel</td><td>window, reason code, fee</td><td>/on_cancel, or error</td></tr>
<tr><td>cannot supply</td><td>which commitments</td><td>proactive on_update</td></tr></table>
<p>{ION} When the seller cancels, it sends <code>on_update</code> with a seller reason code. It does not invent a buyer <code>/cancel</code>. No buyer fee is charged.</p>
<p><b>Existing system?</b> {REC} Put an adaptor between your order management system and ONIX: translate inbound messages into your domain calls, and your domain events into callbacks.</p>`,
  example: { ex: 'storefront/on_select', pick: 'message.contract.consideration.0', caption: 'A quote with its breakup lines.' },
  developer: ['Catalogue build and publish, request handlers, pricing and tax, stock reservation, state machine, cancellation policy, grievance handling, reconciliation.'],
  infrastructure: ['ONIX seller adapter, publish plugin, Registry.'],
  mistakes: ['Returning a business refusal as an HTTP 500.', 'Totals that do not equal the breakup.', 'Creating a second order for a repeated /confirm.'],
  advanced: `<p>{ION} A cancellation fee comes from the offer's <code>policies.cancellation.fee</code>, otherwise from the policy named by <code>policyRef</code>. The delivery charge is refunded on a buyer full cancellation.</p>`,
  exercise: { type: 'match', prompt: 'What does the seller send?', options: ['Callback with message', 'Callback with error', 'Proactive on_update', 'Unsolicited on_status'], items: [['Quote requested for an item in stock', 0, 'A normal /on_select.'], ['Cancel requested after the window closed', 1, 'POL_CANCELLATION_NOT_ALLOWED.'], ['Item found damaged before dispatch', 2, 'Seller-initiated cancellation.'], ['Courier picks up the parcel', 3, 'DISPATCHED.']] },
  check: [
    { q: 'Who creates the contract ID?', o: ['Buyer app', 'Seller app', 'Registry'], a: 1, why: 'In /on_confirm.' },
    { q: 'How do you report out of stock at /select?', o: ['HTTP 500', 'on_select carrying error', 'Silence'], a: 1, why: 'Business failures travel in the callback.' },
    { q: 'Partial cancellation leaves the contract…', o: ['CANCELLED', 'ACTIVE', 'DRAFT'], a: 1, why: 'Only the cancelled commitments close.' }],
  lab: 'code:seller',
  sources: [`${SF}/pattern.yaml`, `${CX}/variant.yaml`, 'examples/release2/flows/trade/patterns/storefront/v1/on_select.json', `${RA}bpp-application/`, HB]
},
{
  id: 'changes', title: 'Cancellation and order changes', minutes: 12,
  summary: 'Preview, full, partial, refused and seller-initiated cancellation.',
  simple: `<p>Orders change. ION defines how to ask what a change would cost, make it, refuse it and account for the money.</p>`,
  why: `<p>Refunds and fees must come out the same on both sides.</p>`,
  technical: `<table><tr><th>Branch</th><th>Messages</th><th>Result</th></tr>
<tr><td>Preview</td><td>cancel + on_cancel, try: true</td><td>nothing changes</td></tr>
<tr><td>Buyer full</td><td>cancel → on_cancel</td><td>contract CANCELLED, commitments CLOSED</td></tr>
<tr><td>Buyer partial</td><td>cancel with commitmentIds</td><td>contract stays ACTIVE, price replaced for what remains</td></tr>
<tr><td>Rejected</td><td>on_cancel with error</td><td>nothing changes</td></tr>
<tr><td>Seller</td><td>on_update, unasked</td><td>as above, no buyer fee</td></tr></table>
<p>{ION} Cancelling some units of one line is an <code>update</code>, not a cancellation. {ION} The variant applies after <code>on_confirm</code> and before delivery.</p>
<p class="warn">The specifications disagree on the latest point: the Storefront <code>pattern.yaml</code> window says <code>on_status[DISPATCHED]</code>, while the cancellation variant says any time before a terminal state. The offer's own policy decides whether a particular cancellation is allowed.</p>
<p>{ION} The Storefront examples also include a normal return and a substitution. These lessons do not cover them yet. There are no return-to-origin examples, so do not build that from guesswork.</p>`,
  example: { ex: 'cancellation/cancel_partial', pick: 'message', caption: 'A partial cancellation names the commitments.' },
  developer: ['Buyer: show fee and refund before committing.', 'Seller: apply the offer’s policy, recompute price, allocations and refund.'],
  infrastructure: ['ONIX carries and validates the messages. It computes nothing.'],
  mistakes: ['Applying a preview as if it were real.', 'Not recomputing the buyer finder fee after a partial cancellation.', 'Seller sending a fake /cancel.'],
  advanced: `<p>Money already paid out is corrected later through reconciliation as an adjustment settlement. The paid settlement is not sent again.</p>`,
  exercise: { type: 'match', prompt: 'Which branch?', options: ['Preview', 'Partial', 'Rejected', 'Seller-initiated'], items: [['“How much would I get back?”', 0, 'try: true.'], ['Buyer drops one of two items', 1, 'commitmentIds.'], ['Policy window has passed', 2, 'AsyncError.'], ['Warehouse cannot find the item', 3, 'on_update with ITEM_OUT_OF_STOCK.']] },
  check: [
    { q: 'Refund in a buyer full cancellation equals…', o: ['the amount minus cancellation fees', 'always the full amount', 'the delivery charge'], a: 0, why: 'refundAmount = amount − fees.' },
    { q: 'After a rejected cancellation, can the buyer try again?', o: ['No', 'Yes, with a new messageId'], a: 1, why: 'The error closed only that message.' },
    { q: 'Which of these has no example messages in Release 2?', o: ['Return', 'Substitution', 'Return-to-origin'], a: 2, why: 'The Storefront examples include a return and a substitution, but no return-to-origin.' }],
  lab: 'txn:cancel-partial',
  sources: [`${CX}/variant.yaml`, 'examples/release2/flows/trade/variants/cancellation/v1/cancel_partial.json', 'examples/release2/flows/trade/variants/cancellation/v1/on_cancel_rejected.json', `${SF}/pattern.yaml`]
},
{
  id: 'support', title: 'Grievances and reconciliation', minutes: 14,
  summary: 'Handling complaints and agreeing who is paid what.',
  simple: `<p>A grievance records a problem and its resolution. Reconciliation is both sides agreeing the money before it is paid out.</p>`,
  why: `<p>Trust between strangers depends on both.</p>`,
  technical: `<p><b>Grievance</b> uses <code>/support</code> and <code>/on_support</code> carrying <code>ion:IONGrievance</code> in <code>supportAttributes</code>.</p>
<pre><code>support OPENED → on_support ACKNOWLEDGED → on_support RESOLUTION_PROPOSED
 → support RESOLUTION_DECIDED (only if explicit agreement is needed)
 → on_support ACTION_COMPLETED → on_support RESOLVED</code></pre>
<p>{ION} Returns and cancellations within policy use update and cancel, not support. Agreeing a resolution moves no money; the refund runs through settlement.</p>
<p><b>Reconciliation</b>: once settlement is due, either side can start. It takes three messages: one side proposes the figures, the other responds with <code>accord</code> true or false per settlement, and the first side reaffirms what was accepted. The seller side starts with <code>/on_reconcile</code>; the buyer side starts with <code>/reconcile</code>. Agreed settlements go to SEAM, ION's settlement assurance step, which verifies funds and accounts before the payment provider pays out. Disputed or pending ones can be proposed again with the same <code>transactionId</code> and a new <code>messageId</code>.</p>`,
  example: { ex: 'storefront/on_reconcile', pick: 'message.settlementSummary', caption: 'The totals in the seller’s proposal.' },
  developer: ['Grievance case store and SLA timers.', 'A ledger that can reproduce commission and net payable for every order.', 'Resend logic for disputed settlements only.'],
  infrastructure: ['ONIX validates /reconcile when ion-additional.yaml is configured. SEAM and the payment provider move money.'],
  mistakes: ['Treating an accepted resolution as a refund already paid.', 'Resending agreed settlements.', 'Using IONSettlementReconciliation inside order messages; it belongs only in reconcile.'],
  advanced: `<p>A BPP can open a seller grievance with an unsolicited <code>on_support</code>. The flow calls this an ION rule pending Beckn approval.</p>`,
  exercise: { type: 'order', prompt: 'Order a grievance.', items: ['support: OPENED', 'on_support: ACKNOWLEDGED', 'on_support: RESOLUTION_PROPOSED', 'support: RESOLUTION_DECIDED', 'on_support: ACTION_COMPLETED', 'on_support: RESOLVED'], why: 'Open, acknowledge, propose, decide, execute, resolve.' },
  check: [
    { q: 'accord: false means…', o: ['the counterparty does not agree that settlement’s figures', 'the order is cancelled', 'payment succeeded'], a: 0, why: 'The reason is in dispute.' },
    { q: 'Which schema carries reconciliation figures?', o: ['IONPayment', 'IONSettlementReconciliation', 'IONGrievance'], a: 1, why: 'IONPayment is for order messages.' },
    { q: 'Where is /reconcile defined?', o: ['ion-beckn.yaml', 'ion-additional.yaml'], a: 1, why: 'It is an ION addition.' }],
  lab: 'txn:grievance',
  sources: [`${SF}/pattern.yaml`, ADD, `${R}/schema/common/Grievance/v1/attributes.yaml`, `${R}/schema/common/Settlement/v1/attributes.yaml`]
},
{
  id: 'testing', title: 'Testing an integration', minutes: 12,
  summary: 'Positive and negative tests, a mock counterparty and evidence.',
  simple: `<p>Show that your app does the right thing when the other side behaves, and when it does not.</p>`,
  why: `<p>Other participants will send late, repeated and wrong messages.</p>`,
  technical: `<table><tr><th>Level</th><th>Test</th></tr>
<tr><td>Message</td><td>Every outbound message validates; invalid inbound is refused.</td></tr>
<tr><td>Handler</td><td>Duplicate, late, out-of-order, unknown transaction, error callback.</td></tr>
<tr><td>Transaction</td><td>Full order, cancellation, grievance, reconciliation with a counterparty.</td></tr>
<tr><td>Failure</td><td>Timeout, bad signature, expired message, unknown participant.</td></tr></table>
<p>{ION} The build-to-live path in the handbook: study examples, install ONIX, build, test on the testnet with a simulated or sample counterparty, run the DevLabs unit tests, then flow tests, then onboard to production through ION Central. Certification is manual today, and ION has to state which tests are mandatory.</p>
<p>{REC} Record for each test: transaction ID, message IDs, payloads with personal data masked, ACKs, resulting state and the specification commit.</p>
<p class="warn">Passing the labs here is not conformance and not certification.</p>`,
  example: { code: `// ILLUSTRATIVE negative test
given  a confirmed order in state DELIVERED
when   on_status PACKED arrives
then   respond ACK, keep DELIVERED, log the out-of-order message` },
  developer: ['Automated tests, a fake counterparty, evidence log.'],
  infrastructure: ['ION testnet (ion-onix), reference apps as counterparties, DevLabs test scripts.'],
  mistakes: ['Testing only the happy path.', 'Testing against yourself only, so shared mistakes pass.', 'Claiming conformance without running the applicable tests.'],
  advanced: `<p>The specification repository has its own gates, such as <code>tools/release/validate_release.rb</code> and Rego tests under <code>rules/tests</code>. They test the specification, not your app.</p>`,
  exercise: { type: 'multi', prompt: 'Which belong in a negative test suite? Select all.', options: ['Expired signature', 'Duplicate /confirm', 'A normal /select', 'on_status for an unknown transactionId', 'Missing required field'], answers: [0, 1, 3, 4], why: 'A normal /select is the positive case.' },
  check: [
    { q: 'What proves production readiness?', o: ['Finishing these lessons', 'Passing the applicable ION tests and review', 'A successful single order'], a: 1, why: 'Reading and labs are learning, not certification.' },
    { q: 'Best counterparty for early testing?', o: ['Production sellers', 'Testnet or reference apps'], a: 1, why: 'Never test against production.' },
    { q: 'What should evidence include?', o: ['Private keys', 'IDs, payloads, ACKs, resulting state'], a: 1, why: 'Never include keys.' }],
  sources: [HB, `${R}/rules/tests/`, 'CONTRIBUTING.md', `${R}/errors/registry.json`]
},
{
  id: 'debugging', title: 'Diagnosing failures', minutes: 12,
  summary: 'Find the layer first, then the cause.',
  simple: `<p>Ask where the message stopped. Each layer fails differently.</p>`,
  why: `<p>A signature problem and a stock problem have different owners.</p>`,
  technical: `<table><tr><th>Symptom</th><th>Likely layer</th><th>Look at</th></tr>
<tr><td>Connection refused, no ACK</td><td>Network or wrong URI</td><td>bapUri/bppUri, routing target</td></tr>
<tr><td>Routing error from your ONIX</td><td>Routing rules</td><td>version and endpoint list</td></tr>
<tr><td>401 NACK, AUT_…</td><td>Trust</td><td>keyId, registry record, clock, body changes</td></tr>
<tr><td>400 NACK, SCH_…</td><td>Schema</td><td>path in the error, release of your schema URL</td></tr>
<tr><td>ACK but no callback</td><td>Other side, or your receiver</td><td>your receiver logs, then /status or contact</td></tr>
<tr><td>Callback with error</td><td>Business</td><td>error.code and message</td></tr></table>
<p>{BKN} Canonical error codes have prefixes: CTX_ context, NET_ network, AUT_ authentication, SCH_ schema, POL_ policy, BIZ_ business, DOM_ domain. {ION} ION's own sector codes (such as <code>ION-A2001</code>) are in <code>errors/registry.json</code>.</p>`,
  example: { code: `// ILLUSTRATIVE NACK; code from the ErrorCode enum
{ "message": { "status": "NACK", "messageId": "…",
  "error": { "code": "AUT_SIGNATURE_INVALID", "message": "Signature validation failed" } } }` },
  developer: ['Log IDs on every line. Keep raw inbound bytes long enough to debug signatures.'],
  infrastructure: ['ONIX logs and telemetry; ION Observability for network-level events.'],
  mistakes: ['Changing three settings at once.', 'Logging private keys or full personal data.', 'Assuming the other side is wrong before reading your own ONIX log.'],
  advanced: `<p>The signing document mentions codes like <code>ION-1001</code>, which are not in the Release 2 error registry. Rely on the codes your adapter actually returns and the registry.</p>`,
  exercise: { type: 'match', prompt: 'Where do you look first?', options: ['Routing', 'Trust', 'Schema', 'Business'], items: [['“no routing rules found for version”', 0, 'The routing file has no rule for that version.'], ['AUT_KEY_NOT_FOUND', 1, 'keyId or registry record.'], ['SCH_FIELD_NOT_ALLOWED', 2, 'An extra field.'], ['on_select with error', 3, 'The seller refused.']] },
  check: [
    { q: 'ACK received, callback never arrives. First check?', o: ['Your receiver and callback URL', 'Your database vendor'], a: 0, why: 'It may have arrived and been refused by your side.' },
    { q: 'Which prefix means authentication?', o: ['SCH_', 'AUT_', 'BIZ_'], a: 1, why: 'AUT_ codes.' },
    { q: 'Signature fails only for large bodies passed through a proxy. Likely cause?', o: ['The proxy rewrites the body', 'The price is too high'], a: 0, why: 'Any byte change breaks the digest.' }],
  lab: 'code:signature',
  sources: [API, `${R}/errors/README.md`, 'docs/ION_Transport_and_Signing.md', HB]
},
{
  id: 'spec', title: 'Creating specification content', minutes: 18,
  summary: 'Reuse first, then extend, with examples, tests and a compatibility review.',
  simple: `<p>When the network cannot express something you need, you propose an addition. Most of the time something already can.</p>`,
  why: `<p>Every participant has to live with each new field.</p>`,
  technical: `<ol><li>State the business requirement and who acts on the data.</li><li>Search existing core objects and packs.</li><li>Choose the smallest change in the right pack.</li><li>Update <code>attributes.yaml</code>, <code>schema.json</code>, <code>context.jsonld</code>, <code>vocab.jsonld</code>, profile, examples and README together.</li><li>Add positive and negative tests.</li><li>Review compatibility and record it in the change log.</li></ol>
<p>{ION} A published release is immutable; changes go into a draft release. Release 2 is the draft.</p>
<table><tr><th>Usually compatible</th><th>Breaking</th></tr>
<tr><td>New optional field where unknown fields are allowed</td><td>New required field</td></tr>
<tr><td>Clearer description</td><td>Renaming or removing a field, enum value, term or IRI</td></tr>
<tr><td></td><td>Narrowing a type or closing an open object</td></tr>
<tr><td></td><td>Adding an enum value that receivers must understand (old strict validators reject it)</td></tr></table>
<p>Work through it in the <a href="#/lab/spec">specification lab</a>.</p>`,
  example: { code: `# repository layout of one pack
releases/release2/schema/extension/trade/TradePerformance/v1/
  attributes.yaml  schema.json  context.jsonld  vocab.jsonld
  profile.json  renderer.json  README.md  examples/` },
  developer: ['A small, explained pull request with validation output.'],
  infrastructure: ['Repository gates and generators under tools/release.'],
  mistakes: ['Adding a near-duplicate of an existing field.', 'Editing vendored Beckn files.', 'Updating the schema and forgetting context and vocabulary.'],
  advanced: `<p>Cross-field conditions that span two packs go in the flow, profile or policy, with validator coverage, not hidden in one schema.</p>`,
  exercise: { type: 'multi', prompt: 'Which changes break existing integrations? Select all.', options: ['Make an optional field required', 'Add an optional field to an open pack', 'Rename performanceMode', 'Remove an enum value', 'Fix a spelling mistake in a description'], answers: [0, 2, 3], why: 'Existing messages or parsers would fail.' },
  check: [
    { q: 'First step for a new requirement?', o: ['Add a field', 'Review existing objects', 'Open a release'], a: 1, why: 'Reuse first.' },
    { q: 'Can Release 1 be edited to fix a mistake?', o: ['Yes', 'No, correct it in a new release'], a: 1, why: 'Published releases are immutable.' },
    { q: 'Which files define a term and its meaning?', o: ['context.jsonld and vocab.jsonld', 'profile.json only'], a: 0, why: 'Keep them aligned with the schema.' }],
  lab: 'spec:worked',
  sources: ['CONTRIBUTING.md', 'docs/ION_Schema_Style_Guide.md', 'docs/ION_Schema_Design_Guide.md', 'CHANGELOG.md']
},
{
  id: 'architecture', title: 'Designing for production', minutes: 14,
  summary: 'Responsibilities, security, reliability, scale and versions, for technical leads.',
  simple: `<p>Decide who owns each part, what happens when it fails and how you move to the next release.</p>`,
  why: `<p>These choices are expensive to change after launch.</p>`,
  technical: `<pre><code>UI → your backend → adaptor layer → ONIX → network
          │              │            └ Redis (cache, payload store)
          │              └ message log
          └ order, stock, payment, grievance systems</code></pre>
<table><tr><th>Concern</th><th>{REC} Practice</th></tr>
<tr><td>Security</td><td>Keys in a secret manager; caller endpoint private; TLS everywhere; mask personal data.</td></tr>
<tr><td>Reliability</td><td>Persist then ACK; queue the work; retry sends with limits; timers for missing callbacks.</td></tr>
<tr><td>Scale</td><td>Stateless handlers; partition by transaction ID so one order is processed in sequence.</td></tr>
<tr><td>Versions</td><td>Pin release URLs and specification commit; plan to run two releases during a change.</td></tr>
<tr><td>Operations</td><td>Alert on NACK rate, callback latency, reconciliation disputes, key expiry.</td></tr></table>
<p>{ION} Release channels: Release 1 is <b>current</b> and Release 2 is a <b>mutable draft</b> whose public URLs are unsupported until publication. These lessons follow Release 2 as the demo's reference. Check which release your environment requires before you build.</p>`,
  example: { code: `# releases/channels.yaml
current: release1
next: null
lts: []` },
  developer: ['All application-level design above.'],
  infrastructure: ['ONIX, Redis, hosting, ION shared services.'],
  mistakes: ['One key shared across environments.', 'No plan for a release change.', 'Assuming retries are harmless without idempotency.'],
  advanced: `<p>ONIX instances can be scaled out if they share the cache used for payloads, so callbacks can still be chained to request signatures.</p>`,
  exercise: { type: 'match', prompt: 'Which concern?', options: ['Security', 'Reliability', 'Versioning'], items: [['Private key in a source repository', 0, 'Rotate it at once.'], ['Callback lost during a restart', 1, 'Persist before acknowledging.'], ['Draft schema URL changes under you', 2, 'Pin and monitor.']] },
  check: [
    { q: 'Which release is “current” in channels.yaml?', o: ['Release 1', 'Release 2'], a: 0, why: 'Release 2 is a draft.' },
    { q: 'Safe order on receipt?', o: ['ACK, then try to save', 'Save, ACK, process'], a: 1, why: 'Do not acknowledge what you can lose.' },
    { q: 'Who owns order state?', o: ['ONIX', 'Your application'], a: 1, why: 'Always yours.' }],
  sources: ['releases/channels.yaml', 'README.md', 'docs/ION_Release_Channel_Policy.md', HB, `${RA}TECHNICAL_ARTIFACT.md`]
},
{
  id: 'golive', title: 'Going live', minutes: 8,
  summary: 'From working on your laptop to a real order on the network.',
  simple: `<p>Working against a test partner is not the same as being live. You also need ION to approve your organisation, and a real order to succeed.</p>`,
  why: `<p>The paperwork takes time. Starting it late delays your launch.</p>`,
  technical: `<p>The developer handbook gives two tracks to run side by side.</p>
<table><tr><th>Your software</th><th>Your organisation</th></tr>
<tr><td>Test on the testnet with a simulated or sample counterparty.</td><td>Register in ION Central and add contacts and roles.</td></tr>
<tr><td>Run the DevLabs unit tests, then the flow tests.</td><td>Create your buyer or seller participant profile.</td></tr>
<tr><td>Fix defects and keep the evidence.</td><td>Complete business checks (KYB) and the participation agreement.</td></tr>
<tr><td>Configure production endpoints and keys.</td><td>Take the test results to ION’s manual certification review.</td></tr></table>
<p>Then register your production identity, keys and endpoints (sellers also their catalogue location), agree support and payment arrangements, and run a controlled live order.</p>
<p>The handbook names three separate states: <b>technically integrated</b>, <b>production enabled</b> and <b>commercially live</b>.</p>
<p class="warn">The handbook says this is a roadmap, not a promise that every portal step exists in this order. Certification is manual today, and ION has to state which tests are mandatory. Follow the current ION Central workflow.</p>`,
  example: { code: `Technically integrated  works against a test counterparty
Production enabled      meets ION's activation requirements
Commercially live       completes and supports real transactions` },
  developer: ['Test evidence, production configuration, key management and someone on call.'],
  infrastructure: ['ION Central for onboarding. DevLabs for tests.'],
  mistakes: ['Leaving registration until the code is finished.', 'Reusing test keys in production.', 'Treating a production registration as a launch.'],
  advanced: `<p>Pin the release or commit you were tested against, and check it again before each change.</p>`,
  exercise: { type: 'order', prompt: 'Put these in a sensible order.', items: ['Run the DevLabs unit tests', 'Run the DevLabs flow tests', 'Take results to the certification review', 'Register production keys and endpoints', 'Run a controlled live order'], why: 'Unit tests come before flow tests, and nothing goes live before review and production registration.' },
  check: [
    { q: 'You pass all tests against a sample counterparty. You are…', o: ['technically integrated', 'commercially live', 'certified'], a: 0, why: 'Production approval and real orders come later.' },
    { q: 'How is certification done today?', o: ['Automatically by ONIX', 'By manual review at ION', 'It is not needed'], a: 1, why: 'The handbook says it is manual.' },
    { q: 'When should ION Central registration start?', o: ['After launch', 'Alongside the build'], a: 1, why: 'The two tracks run in parallel.' }],
  sources: ['docs/ION_Developer_Integration_Handbook.md']
}
];
