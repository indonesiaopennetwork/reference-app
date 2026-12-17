# Learn ION curriculum

Generated from learn/content. Do not edit by hand.

Concept states: Not started; Learning (opened); Practised (exercise solved); Demonstrated (all knowledge-check answers right in one submission, plus the lab task where listed).

## First screen
Learn: Understand ION tech, Find a topic, Explore the ION repository. Build: buyer app, seller app.

## Journeys
### ION tech
1. How messages move: Requests, acknowledgements and callbacks; Both apps send and receive; Identifiers, state and duplicates
2. Who to trust: Registry, lookup and routing; Digital signatures
3. Messages and tools: JSON-LD: what a field means; Working with ONIX

### Buyer app
1. Understand the basics: The network and who does what; Requests, acknowledgements and callbacks; Both apps send and receive; Catalogue publication and crawling; Identifiers, state and duplicates
2. Connect and sign messages: Registry, lookup and routing; Digital signatures; Working with ONIX (tasks: code:routing, code:signature)
3. Take an order: Schemas and validation; Building the buyer side (tasks: code:validate, code:correlate, code:buyer)
4. Changes, complaints, settlement: Cancellation and order changes; Grievances and reconciliation (tasks: txn:cancel-partial, txn:grievance)
5. Test and go live: Testing an integration; Diagnosing failures; Going live (tasks: code:receive, code:duplicates, txn:failure)

### Seller app
1. Understand the basics: The network and who does what; Requests, acknowledgements and callbacks; Both apps send and receive; Catalogue publication and crawling; Identifiers, state and duplicates
2. Connect and sign messages: Registry, lookup and routing; Digital signatures; Working with ONIX (tasks: code:routing, code:signature)
3. Take an order: Schemas and validation; Building the seller side (tasks: code:validate, code:seller, payload:wrong-total)
4. Changes, complaints, settlement: Cancellation and order changes; Grievances and reconciliation (tasks: txn:cancel-partial, txn:grievance)
5. Test and go live: Testing an integration; Diagnosing failures; Going live (tasks: code:receive, code:duplicates, txn:failure)

## Topics
- Messages: The network and who does what; Requests, acknowledgements and callbacks; Both apps send and receive; Catalogue publication and crawling; Identifiers, state and duplicates
- Identity and signing: Registry, lookup and routing; Digital signatures
- Message structure: JSON-LD: what a field means; Schemas and validation
- ONIX and debugging: Working with ONIX; Diagnosing failures
- Order changes, complaints, money: Cancellation and order changes; Grievances and reconciliation
- Building and going live: Building the buyer side; Building the seller side; Designing for production; Testing an integration; Going live
- Specifications: Creating specification content

## Lessons
| Lesson | Minutes | Exercise | Questions | Lab task |
|---|---|---|---|---|
| The network and who does what | 3 | match | 3 |  |
| Requests, acknowledgements and callbacks | 3 | order | 3 | code:receive |
| Both apps send and receive | 2 | match | 3 |  |
| Identifiers, state and duplicates | 3 | multi | 3 | code:duplicates |
| Catalogue publication and crawling | 2 | match | 3 |  |
| Registry, lookup and routing | 3 | match | 3 | code:routing |
| Digital signatures | 3 | multi | 3 | code:signature |
| JSON-LD: what a field means | 3 | match | 3 |  |
| Schemas and validation | 2 | match | 3 | code:validate |
| Working with ONIX | 3 | order | 3 | code:routing |
| Building the buyer side | 2 | multi | 3 | code:buyer |
| Building the seller side | 2 | match | 3 | code:seller |
| Cancellation and order changes | 2 | match | 3 | txn:cancel-partial |
| Grievances and reconciliation | 2 | order | 3 | txn:grievance |
| Testing an integration | 2 | multi | 3 |  |
| Diagnosing failures | 2 | match | 3 | code:signature |
| Creating specification content | 2 | multi | 3 | spec:worked |
| Designing for production | 2 | match | 3 |  |
| Going live | 2 | order | 3 |  |

## Coding labs
- 1. Receive a callback
- 2. Correlate a callback with a transaction
- 3. Validate an ION payload
- 4. Handle duplicate messages
- 5. Buyer side: build /init from /on_select
- 6. Seller side: answer /select
- 7. Diagnose a routing failure
- 8. Diagnose a signature failure

## Transaction flows
- Normal order (19 steps)
- Cancellation preview (2 steps)
- Full cancellation (2 steps)
- Partial cancellation (2 steps)
- Refused cancellation (2 steps)
- Seller cancellation (1 steps)
- Order update (4 steps)
- Grievance (6 steps)
- Reconciliation (3 steps)
