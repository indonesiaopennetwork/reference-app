// Lesson content. No interface code here. See ../../README.md for the format.
// Tags: {ION} ION requirement, {BKN} adopted Beckn requirement, {GEN} general technical concept,
// {REC} implementation recommendation, {ILL} illustrative example.
const SF = 'releases/release2/flows/trade/patterns/storefront/v1';
const API = 'releases/release2/schema/core/api/v2.0.0/ion-beckn.yaml';
const HB = 'docs/ION_Developer_Integration_Handbook.md';
const RA = 'reference-app:';

export default [
{
  id: 'network', title: 'The network and who does what', minutes: 10,
  summary: 'Buyer apps, seller apps, the Registry, ONIX and the ION specifications.',
  simple: `<p>ION is an <b>open network</b>: independent businesses trade with each other through shared rules instead of one company's marketplace. A shopper uses a <b>buyer app</b>. A business sells through a <b>seller app</b>. The two can be built by different companies that have never met.</p>`,
  why: `<p>Your app will talk to apps you did not build. Nothing works unless both sides read the same message the same way, can tell who sent it, and know what happens next.</p>`,
  technical: `<div data-widget="architecture"></div>
<table><tr><th>Term</th><th>Meaning</th></tr>
<tr><td><b>Network participant (NP)</b></td><td>An organisation that runs an app on the network.</td></tr>
<tr><td><b>BNP / SNP</b></td><td>Buyer and Seller Network Participant: the organisation's role on ION.</td></tr>
<tr><td><b>BAP / BPP</b></td><td>The protocol roles those participants play: Beckn Application Platform (buyer side) and Beckn Provider Platform (seller side).</td></tr>
<tr><td><b>CN / PN</b></td><td>Consumer Node and Producer Node. The API files use these names in Beckn 2.0.</td></tr>
<tr><td><b>Provider</b></td><td>The business that actually sells. It may not be the company that runs the seller app.</td></tr>
<tr><td><b>Registry</b></td><td>The directory holding each participant's identity, address and public key.</td></tr>
<tr><td><b>ONIX</b></td><td>The network adapter you run next to your app. It signs, verifies, validates and routes.</td></tr>
<tr><td><b>ION specifications</b></td><td>The <code>ion-specs</code> repository: APIs, schemas, flows, errors and policies.</td></tr></table>
<p>{ION} ION specifications are based on Beckn Protocol 2.0.0. ION keeps its own copy of the API contract, <code>ion-beckn.yaml</code>, and adds <code>ion-additional.yaml</code> for endpoints Beckn does not define (reconciliation). You do not need the Beckn core repository to integrate.</p>`,
  example: { ex: 'storefront/select', pick: 'context', caption: 'Every message names both sides in its context.' },
  developer: ['Your business functions: catalogue, stock, pricing, orders, payments, support.', 'A backend that sends requests or callbacks through ONIX and receives them from it.', 'Stored order and message state.', 'Your own user sign-in. Network signatures do not identify your end users.'],
  infrastructure: ['ONIX: signing, signature verification, schema validation, routing, message logs.', 'Registry: participant records and public keys.', 'Licensed payment provider (PJP): holds and moves money.'],
  mistakes: ['Treating ION as a central marketplace that stores your orders. It does not.', 'Assuming a buyer app is also a seller app. Each role is built and tested separately.', 'Using BAP to mean the company. BAP is the role in a message; the company is the participant.'],
  advanced: `<p>One organisation can hold both roles. The reference app does this: one identity, two backends, two ONIX adapters.</p>`,
  exercise: { type: 'match', prompt: 'Match each job to who does it.', options: ['Your application', 'ONIX', 'Registry'],
    items: [['Decide whether an item is in stock', 0, 'Stock is a business decision. No shared component knows your inventory.'], ['Sign an outbound message', 1, 'The signer plugin does this with the key you configure.'], ['Hold a participant’s public key', 2, 'Receivers look the key up there to verify signatures.'], ['Decide the price of a quote', 0, 'Pricing belongs to the seller application.']] },
  check: [
    { q: 'Where is the order stored in ION?', o: ['In a central ION order database', 'In each participant’s own systems', 'In the Registry'], a: 1, why: 'Each side keeps its own record and keeps it in step through messages.' },
    { q: 'Which role sends /select?', o: ['BPP', 'BAP', 'Registry'], a: 1, why: 'The buyer side asks; the seller side answers with /on_select.' },
    { q: 'What is ion-additional.yaml for?', o: ['Endpoints ION defines that Beckn does not', 'ONIX routing rules', 'Participant keys'], a: 0, why: 'In Release 2 it defines /reconcile and /on_reconcile.' }],
  sources: ['README.md', HB, API, 'releases/release2/schema/core/api/v2.0.0/ion-additional.yaml']
},
{
  id: 'async', title: 'Requests, acknowledgements and callbacks', minutes: 14,
  summary: 'The one idea that makes network APIs different from ordinary REST.',
  simple: `<p>On a normal API you ask and get the answer in the same reply. On ION you ask, get a receipt, and the answer arrives later as a separate message sent to you.</p>`,
  why: `<p>Sellers may need to check stock, price a basket or wait for a warehouse. No connection stays open while that happens.</p>`,
  technical: `<table><tr><th>Term</th><th>What it is</th></tr>
<tr><td>HTTP request and response</td><td>One call and its immediate reply on the same connection.</td></tr>
<tr><td>Acknowledgement (ACK)</td><td>The immediate reply: your message was authenticated and accepted for processing.</td></tr>
<tr><td>Business response</td><td>The actual outcome: a quote, an order, a refusal.</td></tr>
<tr><td>Callback</td><td>A new request from the other side that carries the business response, such as <code>/on_confirm</code>.</td></tr>
<tr><td>Listener / webhook</td><td>The HTTP endpoint in your app that receives callbacks or requests.</td></tr></table>
<pre><code>Buyer app            Seller app
   | POST /confirm      |
   |------------------->|
   |   200 ACK          |   received, not yet accepted as an order
   |<-------------------|
   |      ...           |   seller checks and creates the order
   | POST /on_confirm   |
   |<-------------------|
   |   200 ACK          |
   |------------------->|</code></pre>
<p>{ION} The ACK body carries <code>message.status</code> (<code>ACK</code> or <code>NACK</code>) and <code>message.messageId</code>. {ION} A callback carries either <code>message</code> (success) or <code>error</code> (failure). An error callback ends the callbacks for that <code>messageId</code>; a retry is a new request with a new <code>messageId</code>.</p>
<p>{BKN} <code>context.ttl</code> says how long a message stays valid after <code>context.timestamp</code>. The Storefront examples use <code>PT30S</code>, 30 seconds.</p>
<div data-widget="async"></div>`,
  example: { ex: 'cancellation/on_cancel_rejected', caption: 'A business refusal arrives as a callback with error and no message.' },
  developer: ['{REC} Save a pending record before you send.', '{REC} Answer the incoming call with an ACK quickly, then process in the background.', '{REC} Decide what the user sees while waiting, and when you give up.', '{REC} Make callback handling safe to repeat.'],
  infrastructure: ['ONIX signs the message, checks the signature of the one you receive and returns the signed ACK.', 'ONIX does not keep your order state or decide what a late callback means.'],
  mistakes: ['Showing “Order confirmed” when the ACK arrives.', 'Doing slow business work before replying, so the sender times out and retries.', 'Treating silence as rejection. You do not know what the other side did.'],
  advanced: `<p>{REC} When a callback does not arrive within your wait time, do not resend blindly. For an existing contract, send <code>/status</code>. Before a contract exists, send a new request with a new <code>messageId</code> in the same transaction, and be ready for the late callback of the first one.</p>`,
  exercise: { type: 'order', prompt: 'Put a confirmation in order.', items: ['Buyer app records the order as pending', 'Buyer app sends /confirm', 'Seller side returns ACK', 'Seller app creates the order', 'Seller app sends /on_confirm', 'Buyer app marks the order confirmed'], why: 'The record is saved first so that a fast callback always has something to match. “Confirmed” is shown only after /on_confirm.' },
  check: [
    { q: 'You receive 200 ACK for /confirm. What do you know?', o: ['The order exists', 'The message was accepted for processing', 'Payment has been received'], a: 1, why: 'The business outcome comes in /on_confirm.' },
    { q: 'An on_cancel arrives with error instead of message. What happened?', o: ['A transport failure', 'The cancellation was refused and nothing changed', 'The order was cancelled'], a: 1, why: 'The cancellation variant’s rejected branch uses an AsyncError and leaves the contract unchanged.' },
    { q: 'What goes into a retry after an error callback?', o: ['The same messageId', 'A new messageId', 'A new transactionId'], a: 1, why: 'The error closed the old messageId. The transaction continues.' }],
  lab: 'code:receive',
  sources: ['docs/ION_Transport_and_Signing.md', API, `${SF}/pattern.yaml`]
},
{
  id: 'two-sided', title: 'Both apps send and receive', minutes: 10,
  summary: 'The actions of an ION Trade order and who is responsible for each.',
  simple: `<p>Neither app is only a client. The buyer app sends requests and must also run an endpoint to receive the answers. The seller app receives requests and must also send messages back, sometimes without being asked.</p>`,
  why: `<p>A buyer app with no public callback address cannot complete a single order.</p>`,
  technical: `<table><tr><th>Buyer to seller</th><th>Seller to buyer</th><th>Purpose</th></tr>
<tr><td>/select</td><td>/on_select</td><td>Quote for chosen items</td></tr>
<tr><td>/init</td><td>/on_init</td><td>Delivery and payment terms</td></tr>
<tr><td>/confirm</td><td>/on_confirm</td><td>Create the order</td></tr>
<tr><td>/status</td><td>/on_status</td><td>Fulfilment state (also pushed unasked)</td></tr>
<tr><td>/track</td><td>/on_track</td><td>Live tracking details</td></tr>
<tr><td>/update</td><td>/on_update</td><td>Change an order</td></tr>
<tr><td>/cancel</td><td>/on_cancel</td><td>Cancel all or some lines</td></tr>
<tr><td>/rate</td><td>/on_rate</td><td>Rate a completed order</td></tr>
<tr><td>/support</td><td>/on_support</td><td>Grievances</td></tr>
<tr><td>/reconcile</td><td>/on_reconcile</td><td>Agree settlement. Either side may start.</td></tr></table>
<p>{ION} Before ordering, the seller publishes its catalogue (<code>/catalog/publish</code>) and buyer apps find it by crawling published catalogues. ION has no <code>/search</code>. <code>/discover</code> is optional.</p>`,
  example: { ex: 'storefront/init', pick: 'context', caption: 'bapUri is where the callback must go.' },
  developer: ['Buyer app: receive every /on_ action you can trigger, plus unsolicited on_status, on_update and on_support.', 'Seller app: receive every request, send every callback, and push state changes.'],
  infrastructure: ['ONIX exposes separate paths for your outbound calls (caller) and for the other side’s calls (receiver).'],
  mistakes: ['Building only request sending and leaving callbacks for later.', 'Rejecting an unsolicited on_status because no /status was sent.'],
  advanced: `<p>{ION} Either side may start reconciliation: the buyer side with <code>/reconcile</code>, the seller side with <code>/on_reconcile</code>. <code>bapId</code> and <code>bppId</code> stay those of the order, and <code>context.senderId</code> says who sent it.</p>`,
  exercise: { type: 'match', prompt: 'Who sends each message?', options: ['Buyer side', 'Seller side'], items: [['/init', 0, 'The buyer supplies delivery and payment choices.'], ['/on_init', 1, 'The seller returns terms and payment instructions.'], ['Unsolicited on_status: DISPATCHED', 1, 'Only the seller knows the parcel left.'], ['/rate', 0, 'The buyer rates the completed order.'], ['/catalog/publish', 1, 'Sellers publish; buyer apps crawl.']] },
  check: [
    { q: 'Which of these is not an ION action?', o: ['/discover', '/search', '/reconcile'], a: 1, why: 'ION has no /search. Buyer apps crawl published catalogues.' },
    { q: 'Where is /on_select sent?', o: ['To context.bapUri', 'To context.bppUri', 'To the Registry'], a: 0, why: 'The request carries the buyer side’s callback address.' },
    { q: 'Can the seller send a message the buyer did not ask for?', o: ['No', 'Yes, for example a status push or a seller cancellation'], a: 1, why: 'State changes are pushed, and seller cancellation uses a proactive on_update.' }],
  sources: [`${SF}/pattern.yaml`, API, HB]
},
{
  id: 'state', title: 'Identifiers, state and duplicates', minutes: 15,
  summary: 'Transaction, message and order IDs, state transitions, retries and idempotency.',
  simple: `<p>Messages arrive late, twice or out of order. Identifiers tell you which order a message belongs to and whether you have already handled it.</p>`,
  why: `<p>A duplicate <code>/confirm</code> must not create two orders. A late <code>PACKED</code> must not undo <code>DELIVERED</code>.</p>`,
  technical: `<table><tr><th>ID</th><th>Who creates it</th><th>What it links</th></tr>
<tr><td><code>context.transactionId</code></td><td>Buyer side, at /select</td><td>The whole business exchange</td></tr>
<tr><td><code>context.messageId</code></td><td>The sender of each new exchange</td><td>A request and its callbacks</td></tr>
<tr><td><code>message.contract.id</code></td><td>Seller, at /on_confirm</td><td>The order on the network</td></tr>
<tr><td>Your internal order ID</td><td>Your app</td><td>Your database. {REC} Keep it separate and map it.</td></tr></table>
<p>{ION} Performance states for standard delivery (<code>states.yaml</code>):</p>
<pre><code>PLANNED → PACKED → DISPATCHED → OUT_FOR_DELIVERY → DELIVERED
   └────────┴──────────┴──→ CANCELLED</code></pre>
<p>{ION} An attempt can also fail: <code>DELIVERY_ATTEMPT_FAILED</code> may be followed by another try, and <code>DELIVERY_FAILED</code> is final.</p>
<p>Contract, commitment, consideration, performance and settlement each have their own status. “Delivered” is a performance state; the contract becomes <code>COMPLETE</code> only when every performance and commitment has reached a final outcome.</p>
<p><b>Important.</b> The four Storefront <code>on_status</code> examples (packed, dispatched, out for delivery, delivered) share <b>one</b> <code>messageId</code>: they are all updates correlated to one <code>/status</code> request. So <code>messageId</code> alone cannot detect duplicates.</p>
<p><b>Idempotency</b> means handling the same message again changes nothing. {REC} Build the duplicate key from <code>messageId</code>, <code>action</code> and a digest of the business content, or the state and timestamp.</p>`,
  example: { ex: 'storefront/on_status_DISPATCHED', pick: 'context', caption: 'Same messageId as the PACKED, OUT_FOR_DELIVERY and DELIVERED updates.' },
  developer: ['Generate UUIDs for transactionId and messageId.', 'Store every message with direction, IDs, action and time.', 'Reject state moves that the state machine does not allow, and investigate them.'],
  infrastructure: ['ONIX can store payloads by messageId (payload store) and logs transaction_id and message_id.', 'Whether a message is a harmless duplicate is your decision.'],
  mistakes: ['Using transactionId as the order ID.', 'Deduplicating on messageId alone and dropping real status updates.', 'Applying messages in arrival order without checking the state machine.'],
  advanced: `<p><code>states.yaml</code> comments say performance codes go in <code>Performance.status.descriptor.code</code>. The API contract defines <code>Performance.status</code> as a Descriptor, and the repository examples send <code>status.code</code>. Follow the contract and examples; this is recorded as an open specification question.</p>`,
  exercise: { type: 'multi', prompt: 'Which state moves should a buyer app accept? Select all.', options: ['PACKED → DISPATCHED', 'DELIVERED → PACKED', 'PACKED → CANCELLED', 'PLANNED → DELIVERED', 'DISPATCHED → OUT_FOR_DELIVERY'], answers: [0, 2, 4], why: 'states.yaml allows forward steps and cancellation before delivery. DELIVERED → PACKED is a late message. PLANNED → DELIVERED skips states and deserves a /status check.' },
  check: [
    { q: 'Which ID stays the same from /select to delivery?', o: ['messageId', 'transactionId', 'timestamp'], a: 1, why: 'transactionId spans the exchange.' },
    { q: 'A second identical /confirm arrives. What should the seller do?', o: ['Create a second order', 'Acknowledge it and not create another order', 'Ignore it without replying'], a: 1, why: 'The sender may not have received the first ACK.' },
    { q: 'Why is messageId alone unsafe for on_status?', o: ['It is not a UUID', 'Several real updates share it', 'It changes on every retry'], a: 1, why: 'The examples show four states under one messageId.' }],
  lab: 'code:duplicates',
  sources: ['releases/release2/schema/extension/trade/TradePerformanceStates/v1/states.yaml', 'examples/release2/flows/trade/patterns/storefront/v1/on_status_DISPATCHED.json', API]
},
{
  id: 'catalog', title: 'Catalogue publication and crawling', minutes: 10,
  summary: 'How a seller becomes findable and how a buyer app finds products.',
  simple: `<p>The seller writes down what it sells and publishes it. Buyer apps collect these published catalogues and search their own copy.</p>`,
  why: `<p>{ION} ION has no network-wide search call. If your catalogue is wrong or unpublished, no buyer sees you.</p>`,
  technical: `<p>A catalogue has a <b>provider</b> (the business), <b>resources</b> (the things) and <b>offers</b> (price and terms). ION adds Indonesian and sector fields through <code>providerAttributes</code>, <code>resourceAttributes</code> and <code>offerAttributes</code>.</p>
<ol><li>The seller app builds one catalogue per provider.</li><li>It publishes with <code>/catalog/publish</code>. The ONIX publish plugin produces signed files and an index.</li><li>The files are hosted at a seller-side location registered in the Registry.</li><li>A buyer app, or a discovery service it uses, fetches, verifies and indexes them.</li></ol>
<p>{ION} <code>/catalog/on_publish</code> is deprecated. The API files still define it and the central <code>/catalog/*</code> endpoints; a new integration does not start there.</p>`,
  example: { ex: 'storefront/catalog_publish', pick: 'message.catalogs.0.offers.0', caption: 'An offer with price and policy references.' },
  developer: ['Seller: keep catalogues accurate and republish on change.', 'Buyer: crawl, verify, index, rank, and drop stale or retired offers.'],
  infrastructure: ['ONIX publish plugin: signing and file format.', 'Registry: where a seller’s catalogue index is.'],
  mistakes: ['Expecting a /search callback.', 'Leaving policy references out of offers.', 'Buyer apps showing offers long after they were withdrawn.'],
  advanced: `<p>{ION} In the price, <code>offerAttributes.price.value</code> is the tax-inclusive selling price, and its components must add up to it exactly.</p>`,
  exercise: { type: 'match', prompt: 'Where does each fact belong?', options: ['Provider', 'Resource', 'Offer'], items: [['Business registration number (NIB)', 0, 'It describes the business.'], ['Product name and images', 1, 'It describes the thing.'], ['Selling price', 2, 'Price is a term of an offer.'], ['Return policy reference', 2, 'Policies are offer terms.'], ['Operating hours', 0, 'They belong to the business.']] },
  check: [
    { q: 'How does a buyer app learn what a seller sells?', o: ['/search', 'By crawling published catalogues', 'From the Registry record itself'], a: 1, why: 'The Registry points to where catalogues are; it does not hold them.' },
    { q: 'Is /discover required?', o: ['Yes', 'No, it is optional'], a: 1, why: 'Crawling is the basis.' },
    { q: 'What holds the price?', o: ['Resource', 'Offer', 'Provider'], a: 1, why: 'Offers carry commercial terms.' }],
  sources: ['examples/release2/flows/trade/patterns/storefront/v1/catalog_publish.json', `${SF}/pattern.yaml`, HB, API]
},

{
  id: 'registry', title: 'Registry, lookup and routing', minutes: 14,
  summary: 'Three different questions: who sells this, where do I send, and which key do I trust.',
  simple: `<p>The Registry is a trusted address book. When a signed message arrives, you use it to find the sender's public key.</p>`,
  why: `<p>Without it, anyone could claim to be any seller.</p>`,
  technical: `<table><tr><th>Question</th><th>Answered by</th><th>Call</th></tr>
<tr><td><b>Product discovery</b>: who sells this?</td><td>Published catalogues</td><td>Crawl, or optional /discover</td></tr>
<tr><td><b>Endpoint</b>: where do I send this message?</td><td><code>context.bapUri</code> / <code>context.bppUri</code>, or a fixed URL in ONIX routing</td><td>No per-message lookup in the reference configuration</td></tr>
<tr><td><b>Public key</b>: did they really send it?</td><td>Registry record named by the signature's <code>keyId</code></td><td>ONIX registry plugin</td></tr></table>
<p>A participant record holds a subscriber ID, type (BAP or BPP), endpoint URL, signing public key and encryption public key.</p>
<p>In ONIX 1.9.0 the <code>keyId</code> has three parts, <code>subscriberId|recordId|ed25519</code>, and the lookup is:</p>
<pre><code>GET {registry}/lookup/{subscriberId}/subscribers.beckn.one/{keyId}</code></pre>
<p>ONIX then caches the result and checks the participant belongs to a network you allow.</p>
<div data-widget="registry"></div>`,
  example: { code: `// Shortened from reference-app: dedi-onboarding-files/ion-scratch-registry.json (a test record)
"details": {
  "countries": ["IDN"],
  "signing_public_key": "nNrq…boY=",
  "subscriber_id": "sample-pn.bpp-backend2.ion-ref-app.ayushmatha.in",
  "type": "BPP"
}` },
  developer: ['Publish your correct endpoint and public key.', 'Keep your private key secret and plan key rotation.', 'Send correct bapUri and bppUri in every message.'],
  infrastructure: ['ONIX looks up, caches and checks network membership.', 'ONIX routing picks the destination from your rules.'],
  mistakes: ['Looking for products in the Registry.', 'Trusting a key that arrived inside the message.', 'A bapUri that points at localhost, or at your app instead of your ONIX receiver.'],
  advanced: `<p>ION documents do not yet agree on details. The signing document writes <code>keyId</code> as <code>{namespace}/{registry}/{record}|ed25519</code> and names <code>registry.ion.id</code>. The reference app's ONIX configuration uses three pipe-separated parts and <code>https://fabric.nfh.global/registry/dedi</code>. Confirm the registry URL and key format for your environment with ION before going live.</p>`,
  exercise: { type: 'match', prompt: 'Which question is being asked?', options: ['Product discovery', 'Endpoint', 'Public key'], items: [['Which sellers near Sudirman have pizza?', 0, 'Answered from crawled catalogues.'], ['Where do I POST on_select?', 1, 'context.bapUri.'], ['Is this signature from sellerapp.ion.id?', 2, 'Look up the key named in keyId.'], ['Verify a signed catalogue file', 2, 'The publisher’s public key is needed.']] },
  check: [
    { q: 'In the reference ONIX setup, how is the callback destination chosen?', o: ['A Registry search by name', 'From context.bapUri', 'From the signature'], a: 1, why: 'Router target type bap/bpp uses the URI in context.' },
    { q: 'What does an unknown key ID usually cause?', o: ['The message is processed anyway', 'Verification fails and the message is rejected', 'ONIX creates a key'], a: 1, why: 'No key means no trust.' },
    { q: 'What must never be in the Registry?', o: ['Public key', 'Private key', 'Endpoint URL'], a: 1, why: 'The private key never leaves its owner.' }],
  lab: 'code:routing',
  sources: ['docs/ION_Transport_and_Signing.md', HB, `${RA}config/local-simple-routing-BAPReceiver.yaml`, `${RA}config/local-simple-bap.yaml.example`, `${RA}dedi-onboarding-files/ion-scratch-registry.json`]
},
{
  id: 'signatures', title: 'Digital signatures', minutes: 16,
  summary: 'Keys, signing, verification, and what HTTPS does not give you.',
  simple: `<p>You hold a secret <b>private key</b> and publish a matching <b>public key</b>. A signature made with the private one can be checked with the public one. If even one character of the message changes, the check fails.</p>`,
  why: `<p>A signature proves which participant sent a message and that nobody altered it. That matters when an order, a price or a refund is disputed.</p>`,
  technical: `<table><tr><th>Idea</th><th>Gives you</th><th>Does not give you</th></tr>
<tr><td>HTTPS</td><td>Privacy between two machines on one hop</td><td>Proof of which participant wrote the message</td></tr>
<tr><td>Encryption</td><td>Only the holder of a key can read it</td><td>Proof of authorship</td></tr>
<tr><td>Signature</td><td>Identity and integrity</td><td>Secrecy. A signed message is readable.</td></tr></table>
<p>{ION} ION uses Ed25519 signatures over a BLAKE2b-512 digest of the <b>raw body bytes</b>, sent in the <code>Authorization</code> header:</p>
<pre><code>Signature keyId="…|…|ed25519",algorithm="ed25519",created="1714000000",
  expires="1714000600",headers="(created) (expires) digest",signature="…"</code></pre>
<p>The bytes that are signed:</p>
<pre><code>(created): 1714000000
(expires): 1714000600
digest: BLAKE-512={base64 of BLAKE2b-512(body)}</code></pre>
<p class="warn"><b>Label matters.</b> ONIX 1.9.0, which the reference apps run, writes the digest line as <code>BLAKE-512=</code>. ION's signing document writes <code>BLAKE2b-512=</code>. The hash is the same, but the signed text is not, so a signature built with the other label fails against ONIX. Use ONIX for signing; if you write your own, match what your counterparty verifies.</p>
<p>{BKN} A solicited callback adds a fourth line, <code>request-signature: …</code>, holding the signature of the request it answers, and lists <code>request-signature</code> in <code>headers</code>. The ACK carries its own signature in a <code>Signature</code> response header.</p>
<div data-widget="signing"></div>`,
  example: { code: `// ILLUSTRATIVE key ID; never put a real private key in a browser or a repository
keyId="buyerapp.example|demo-key-1|ed25519"` },
  developer: ['Generate keys in a secure place. Never commit them or log them.', 'Keep your server clock accurate: created and expires are checked.', 'If you sign yourself, sign the exact bytes you send.'],
  infrastructure: ['ONIX sign and validateSign steps do the signing and verification.', 'ONIX returns a signed ACK.'],
  mistakes: ['Re-formatting the JSON after signing.', 'Treating a user login token as network authentication.', 'Skipping verification in testing and forgetting to turn it on.'],
  advanced: `<p>ONIX 1.9.0 allows a configurable clock skew on <code>created</code> but none on <code>expires</code>. {ION} The signing document recommends <code>expires = created + 600</code>.</p>`,
  exercise: { type: 'multi', prompt: 'A message was signed, then one of these happened. Which make verification fail? Select all.', options: ['Price changed from 89000 to 79000', 'A space was added to the JSON body', 'It was sent over a second HTTPS hop unchanged', 'It is verified with another participant’s public key', 'It is verified after expires'], answers: [0, 1, 3, 4], why: 'The digest covers the raw bytes, the key must match, and expired signatures are rejected. Forwarding unchanged bytes is fine.' },
  check: [
    { q: 'Which key verifies an incoming message?', o: ['Your private key', 'The sender’s public key', 'Your public key'], a: 1, why: 'Found through the Registry from keyId.' },
    { q: 'Does a signature hide the content?', o: ['Yes', 'No'], a: 1, why: 'It proves origin and integrity only.' },
    { q: 'What exactly is hashed?', o: ['The parsed JSON object', 'The raw body bytes', 'The URL'], a: 1, why: 'Two JSON texts with the same meaning have different digests.' }],
  lab: 'code:signature',
  sources: ['docs/ION_Transport_and_Signing.md', API, 'beckn-onix v1.9.0: pkg/plugin/implementation/signer/signer.go', `${RA}discovery-service/internal/signing/signing.go`]
}
];
