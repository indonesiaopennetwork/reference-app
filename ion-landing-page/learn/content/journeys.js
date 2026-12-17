// What the first screen offers, and the order of lessons behind each choice.
// Task ids: code:<lab>, txn:<task>, payload:<task>.
const step = (title, lessons, tasks = []) => ({ title, lessons, tasks });
const basics = step('Understand the basics', ['network', 'async', 'two-sided', 'catalog', 'state']);
const connect = step('Connect and sign messages', ['registry', 'signatures', 'onix'], ['code:routing', 'code:signature']);
const wrong = role => step('Changes, complaints, settlement', ['changes', 'support'], ['txn:cancel-partial', 'txn:grievance']);
const live = step('Test and go live', ['testing', 'debugging', 'golive'], ['code:receive', 'code:duplicates', 'txn:failure']);

export const JOURNEYS = {
  tech: { title: 'ION tech', learn: true, steps: [
    step('How messages move', ['async', 'two-sided', 'state']), step('Who to trust', ['registry', 'signatures']), step('Messages and tools', ['jsonld', 'onix'])] },
  buyer: { title: 'Buyer app', steps: [basics, connect,
    step('Take an order', ['validation', 'buyer'], ['code:validate', 'code:correlate', 'code:buyer']), wrong('buyer'), live] },
  seller: { title: 'Seller app', steps: [basics, connect,
    step('Take an order', ['validation', 'seller'], ['code:validate', 'code:seller', 'payload:wrong-total']), wrong('seller'), live] }
};

// General technology only. How ION uses it is in the lessons.
export const REFRESHERS = {
  http: { name: 'HTTP APIs',
    text: 'A client sends a request to a server: a method such as GET or POST, an address, headers and sometimes a body. The server answers with a status code and often a body. Codes starting 2 mean success, 4 mean the request was wrong, 5 mean the server failed.',
    example: 'POST /orders  →  201 Created',
    more: ['MDN: Overview of HTTP', 'https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/Overview'] },
  json: { name: 'JSON',
    text: 'A text format for data. An object holds named values inside braces. A list holds items inside square brackets. Values are text, numbers, true or false, null, objects or lists. A schema says which names and types are allowed.',
    example: '{ "id": "A1", "items": [ { "name": "Shirt", "qty": 2 } ] }',
    more: ['MDN: Working with JSON', 'https://developer.mozilla.org/en-US/docs/Learn_web_development/Core/Scripting/JSON'] },
  webhooks: { name: 'Webhooks',
    text: 'Instead of you asking again and again, the other system calls your address when it has something for you. You need an endpoint it can reach. Reply quickly, then do the work. Expect that the same call may arrive twice.',
    example: 'their server  →  POST https://your-app.example/callback',
    more: ['GitHub Docs: About webhooks', 'https://docs.github.com/en/webhooks/about-webhooks'] },
  keys: { name: 'Signing keys',
    text: 'You hold a private key and publish the matching public key. You sign a message with the private one, and anyone can check it with the public one. A valid check shows the message came from you and was not changed. Signing does not hide the message.',
    example: 'sign(message, privateKey)  →  signature\nverify(message, signature, publicKey)  →  true or false',
    more: ['MDN: Public-key cryptography', 'https://developer.mozilla.org/en-US/docs/Glossary/Public-key_cryptography'] },
  docker: { name: 'Docker',
    text: 'A container is an app packaged with everything it needs, so it runs the same way on any machine. An image is the package and a container is a running copy. Docker Compose starts several containers together from one file.',
    example: 'docker compose up',
    more: ['Docker: What is a container?', 'https://docs.docker.com/learn/content/what-is-a-container/'] }
};
export const BEFORE = {
  learn: { topics: ['http', 'json', 'webhooks', 'keys'], also: '' },
  build: { topics: ['http', 'json', 'webhooks', 'keys', 'docker'],
    also: 'You also need a backend language (the coding labs use JavaScript). To test on a network you need a public address for callbacks (a tunnel will do) and your own signing keys.' }
};

export const START = {
  buyer: {
    existing: { intro: 'Keep your screens and order system. Add an adaptor and a callback endpoint between them and ONIX. Expect screen changes, because answers arrive later.',
      rows: [['Product search and listing', 'Crawl and index published catalogues'], ['Cart', '/select, then /on_select with the seller’s price'], ['Checkout: address and payment', '/init, then /on_init'], ['Place order', '/confirm. The order exists only after /on_confirm'], ['Your order ID', 'Keep it; map it to contract.id and transactionId'], ['Order status', '/on_status, including unsolicited updates'], ['Cancel or change', '/cancel and /update']] },
    new: { intro: 'You build the shopper’s side (sign-in, browsing, cart, checkout, order history, support, payments) and the ION connection. Start by running the reference buyer (bap-application, bap-frontend, onix-bap), then replace parts.' } },
  seller: {
    existing: { intro: 'Keep your catalogue, stock and order systems. Add a catalogue publisher and an adaptor between them and ONIX.',
      rows: [['Product master', 'Published catalogue: provider, resources, offers'], ['Price and stock check', 'Answer /select with /on_select'], ['Checkout terms', 'Answer /init with /on_init'], ['Order creation', 'Answer /confirm with /on_confirm and a contract ID'], ['Warehouse and courier events', '/on_status'], ['Cannot supply', 'Unsolicited /on_update'], ['Accounting', '/reconcile and /on_reconcile']] },
    new: { intro: 'You build seller and product management, stock and prices, order handling, fulfilment screens and the ION connection. Start by running the reference seller (bpp-application), then replace parts.' } }
};

export const TOPICS = [
  ['Messages', ['network', 'async', 'two-sided', 'catalog', 'state']],
  ['Identity and signing', ['registry', 'signatures']],
  ['Message structure', ['jsonld', 'validation']],
  ['ONIX and debugging', ['onix', 'debugging']],
  ['Order changes, complaints, money', ['changes', 'support']],
  ['Building and going live', ['buyer', 'seller', 'architecture', 'testing', 'golive']],
  ['Specifications', ['spec']]
];

const R = 'releases/release2';
// [folder, what is in it]
export const REPO = [
  [`${R}/schema/core/api/v2.0.0/`, 'The APIs: every action and its envelope.'],
  [`${R}/schema/extension/trade/`, 'Trade fields: offers, contracts, delivery and so on.'],
  [`${R}/schema/common/`, 'Shared fields: address, payment, settlement, grievance.'],
  [`${R}/flows/trade/patterns/`, 'Message order and required fields for each way of trading. Start with storefront.'],
  [`${R}/flows/trade/variants/`, 'Branches such as cancellation.'],
  [`${R}/errors/`, 'ION error codes and what to do about them.'],
  [`${R}/rules/`, 'Business rules written in Rego.'],
  [`${R}/schema/extension/logistics/`, 'Logistics fields. Preview only in Release 2.'],
  ['policies/', 'Published policy terms that offers refer to.'],
  ['docs/', 'Guides: developer handbook, transport and signing, design rules.'],
  ['tools/', 'Scripts that validate a release.']
];
export const REPO_WANT = [
  ['Know which release is current', 'releases/channels.yaml'],
  ['See the request and callback shapes', `${R}/schema/core/api/v2.0.0/ion-beckn.yaml`],
  ['Follow a normal order', `${R}/flows/trade/patterns/storefront/v1/pattern.yaml`],
  ['Copy an example request', 'examples/release2/flows/trade/patterns/storefront/v1/confirm.json'],
  ['Understand the payment fields', `${R}/schema/common/Payment/v1/attributes.yaml`],
  ['Look up an error code', `${R}/errors/registry.json`],
  ['Read the signing rules', 'docs/ION_Transport_and_Signing.md'],
  ['Propose a change', 'CONTRIBUTING.md']
];
