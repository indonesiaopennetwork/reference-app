# ION network extension: additional endpoints

The reconciliation endpoints, `/reconcile` and `/on_reconcile`, are ION
Release 2 `core/api/v2.0.0/ion-additional.yaml` in
[ion-specs](https://github.com/indonesiaopennetwork/ion-specs): every ION
endpoint that Beckn v2.0.0 does not define. Their settlement object,
`IONSettlementReconciliation`, is the ion-specs `common/Settlement/v1`
attribute pack.

Both ONIX adapters load the Beckn core contract and these endpoints from the
published Release 2 (`location`, and `auxiliaryTypes: "url"` /
`auxiliaryLocations`, in the ONIX configs):

```text
https://schema.ion.id/release2/schema/core/api/v2.0.0/ion-beckn.yaml
https://schema.ion.id/release2/schema/core/api/v2.0.0/ion-additional.yaml
```

`ion-additional.yaml` references the first (ion-specs' vendored copy of
Beckn core `v2.0.0-lts`, unchanged). The adapters fetch the settlement pack,
like every other ION `@context` type, from schema.ion.id. A change to either belongs in ion-specs; restart the adapters
to pick it up.

Every `@context` the apps write points at Release 2 too. Orders stored
before the switch keep their Release 1 links for offers and resources, which
the adapters still fetch and validate from schema.ion.id; a stored
settlement object is sent on with the Release 2 link
(`settlement.CurrentContext`).

## Money model: the PJP holds the payment

The buyer pays into the PJP (Penyelenggara Jasa Pembayaran), which **holds**
the funds; neither the BAP nor the BPP receives them. Once both participants
agree a contract's figures, SEAM (Settlement Assurance Mechanism) has the PJP
pay it out:

| Recipient | Receives |
|---|---|
| BPP | `netPayable` = `orderAmount − commission − withholdingAmount − refundAmount` |
| BAP | `commission` — the commission (finder fee) the seller pays it |
| Buyer | `refundAmount` — refunds made before the payout |
| Stays at the PJP | `withholdingAmount` (0 in this app) |

No tax is withheld from payouts. SEAM reads the agreement from the message
log; payout status comes back through the PJP's webhook, outside this API.

## Settlement terms are the seller's, on each offer

The seller publishes its terms on every offer (ion-specs
`feat/offer-settlement-policy`):

- the **buyer finder fee** it pays the buyer app, on the offer's
  consideration: `considerationAttributes.buyerFinderFee`
  (IONTradeConsideration), one per offer -- `feeType` `PERCENT` of the offer's
  item value without tax (`appliesTo: ITEM_TOTAL`) or with tax
  (`ORDER_TOTAL`), or a fixed `AMOUNT` per unit sold, of `feeValue`;
- the **payout term**, `offerAttributes.policies.settlement` (IONTradeOffer)
  -- `settlementBasis` and `settlementWindow`.

The seller sets them per offer on the Add Offer form (under Policies); an
offer without them gets the BPP's defaults (env `COMMISSION_TYPE`, `COMMISSION_VALUE`,
`COMMISSION_APPLIES_TO`, `SETTLEMENT_BASIS`, `SETTLEMENT_WINDOW`) when it is
saved, published or ordered. At `select`, `init` and `confirm` the BPP puts the
terms stored for each offer on the order's commitments, so the buyer app can't
change them. The buyer app takes the seller's fee as it is.

The contract's price consideration carries the order's total fee
(`buyerFinderFee.feeAmount`): each offer's fee on its own items still ordered,
summed; the settlement's `commission` equals it. With several offers, the
payout term giving the latest due date applies. Offers and orders stored the
earlier ways -- the fee as `policies.commission` entries or as a
consideration's `commission`, under the field names `name`, `type`, `value`,
`amount` -- are still read; migration 038 moves stored offers' fees onto their
considerations, and an offer is rewritten when it is next saved or
published.

## The payment in order messages, and the reconciliation object

Order messages carry the payment as ION Release 2 `IONPayment`
(`common/Payment/v1`), the `settlementAttributes` of the contract's payment
settlement. Each share is on the account that receives it
(`allocationFor`, `allocatedAmount`):

| Step | Who | Adds or changes |
|---|---|---|
| `on_select` | BPP | the offers' terms, and the commission on the quoted price |
| `init` | BAP | its account (`holderRole: BAP`, `allocationFor: BAP`, the commission as `allocatedAmount`), `method` / `paymentRail` QRIS, `collectedBy: BAP`, `timing`, `status: PENDING`, `amount` the quoted total |
| `on_init` | BPP | the offers' terms as stored, the commission on its final price; echoes the BAP's account and adds its own (`holderRole: BPP`, `allocationFor: BPP`, the rest); the BAP checks the commission and logs a mismatch |
| `confirm` | BAP | `status: PAID`, `paidAt`, `gatewayRef`; `amount` is the amount paid |
| `on_cancel`, `on_update` | BPP | each refund is a `refundEvents` entry (`COMPLETED`); `refund.refundAmount` is the running total of completed refunds, `status` becomes `PARTIALLY_REFUNDED` or `REFUNDED`, and the allocations follow the items still ordered |

From `on_init` on, the BAP allocation, the BPP allocation and
`refund.refundAmount` add up to `amount`, which stays what was paid. An
`AUTHORIZED` payment is accepted (its `amount` counts as paid). Under
`COST_PLUS`, the BAP's `customerCharges` stay out of `amount`, the
allocations and the refunds. Withholding is not part of order messages.

`/reconcile` and `/on_reconcile` carry the separate
`IONSettlementReconciliation` object, built from the same figures (ion-specs
`Settlement/v1`, "Transaction and reconciliation objects"):

| IONPayment | IONSettlementReconciliation |
|---|---|
| `amount` | `orderAmount` |
| `allocatedAmount` on the `allocationFor: BAP` account | `commission` |
| the `allocationFor: BPP` allocations | `netPayable` (refunds after the payout aside, see below) |
| `refund.refundAmount` | `refundAmount`, itemized in `breakup` per refund event |

Both apps keep this logic in one package, `internal/settlement` (the two
copies are kept identical). Each refund's reconciliation state, and whether
the provider pays it back after the payout, is the app's own bookkeeping, kept
next to the events in the payment's `refundStates`.

Orders stored before Release 2 (an `IONSettlementReconciliation` from `init`
on, each refund a separate TradeSettlement) are still read, with the same
figures, and go out as `IONPayment` the next time they are sent.

The payment no longer carries the terms (`finderFee`, `settlementBasis`,
`settlementWindow`). An order placed before they moved to the offer still
has them there (or in `contractAttributes`), and both apps keep using them for
it: its commission, due date and completion are worked out as before.

## Cancel and update: preview, then commit

`context.try` and `context.requestDigest` (ion-beckn.yaml; Release 2
`flows/trade/R2-lifecycle-rules.md`, "Quantity, cancellation and
substitution"). Every cancel, partial cancel (update) and return (update)
happens in two steps:

| Step | Message | What happens |
|---|---|---|
| Preview | `cancel` / `update`, `try: true` | The BPP works out the result (refund, fees, new total, a return's approval or rejection) and sends it in `on_cancel` / `on_update` with `try: true` and the request's `messageId`. Nothing is saved: not the contract, stock, refund or settlement. The BPP records the BLAKE2b-512 digest of the body it sent (`change_previews`). |
| The buyer decides | | The buyer app shows the preview (refund, fee, new total) with Confirm and Keep order. The BAP keeps the preview body exactly as received. |
| Commit | `cancel` / `update`, `try: false`, `requestDigest: {"digest": "BLAKE-512=<base64>"}` | The BAP sends the same contract again with the digest of that body. The BPP checks it before the ACK: missing, unknown, already used, for another contract, or made before the order changed since is a NACK (HTTP 400, with the reason). Otherwise it applies the change and answers with `try: false` and the commit's `messageId`. |

A BPP may also send an `on_update` preview of its own (`try: true`, its own
`messageId`); the buyer accepts it the same way (an `update` commit with its
digest and contract). This BPP does not send any yet.

The QR guest order page shows no preview: the buyer confirms there, and the
BAP commits the cancel preview as soon as it arrives.

## When a contract is due

A contract is due at `basis event + settlementWindow` -- with several offers,
at the latest of their terms' due dates: delivery for
`AFTER_DELIVERY` / `AFTER_SHIPMENT` (shipment isn't recorded separately),
confirmation for `ON_CONFIRMATION`, the close of the longest return window for
`AFTER_RETURN_WINDOW`. A contract cancelled before delivery is due at the
cancellation plus the window.

A contract sent before it is due on the answering side is answered
`accord: false` with the dispute code `SETTLEMENT_WINDOW_NOT_REACHED` and the
reason (when it falls due, or that the order isn't delivered yet): it is
**pending**, not disputed, and is sent again once due. The other contracts of
the batch are not affected.
The BAP always checks this against the real settlement window;
`RECONCILE_WAIT_FOR_SETTLEMENT_WINDOW=false` only lets a participant send
early.

Each contract's payment is reconciled **once**, together with the refunds
made before it was agreed. A refund made after the payment is agreed is
reconciled as an **adjustment**: a settlement of its own (the refund
event's `id`) with `relatedSettlementId` naming the agreed payment,
`adjustmentType: REFUND`, the amount in `refundAmount` and `recoveryAmount`,
and the other figures 0. It is due at once. The agreed payment itself is
never changed. Sellers of returnable goods can avoid adjustments with
`AFTER_RETURN_WINDOW`.

## Messages

The action says who sends: the BAP always sends `/reconcile` and the BPP
always sends `/on_reconcile`, whoever started the exchange. Each message
carries:

| Field | |
|---|---|
| `phase` | `PROPOSE` (figures to agree), `RESPOND` (the answer, `accord` on every settlement), `FINAL` (the initiator confirms what was accepted) |
| `initiatedBy` | `BAP` or `BPP`: who started the exchange; the same on every message of it |
| `orderDate` | the order date every contract in the message shares; one exchange per BAP, BPP and order date |
| `inReplyToMessageId` | for `RESPOND` the proposal it answers, for `FINAL` the response it confirms, for a second `PROPOSE` the response it follows |
| `reconciliationStatus` | `PENDING` for a proposal; `PENDING` or `DISPUTED` for a response (never `AGREED`); `AGREED` for a final |

An exchange runs:

1. The initiator sends `PROPOSE` with its figures, without `accord`. Its
   settlements become `PENDING`.
2. The other side answers `RESPOND` with its own figures and `accord` on each
   settlement. A settlement answered `accord: true` is `MATCHED`, waiting for
   the final.
3. If every settlement matched, the initiator sends `FINAL`: exactly the
   matched settlements, with the proposed figures unchanged and
   `accord: true`. Only now are they `AGREED`. A final that adds, drops or
   changes a settlement is rejected.
4. If only some matched, the initiator proposes those again (same exchange,
   `inReplyToMessageId` the response) and finalises them once they are
   confirmed. The others are `DISPUTED` or pending.

`context.bapId` / `bppId` are always the pair; `senderId` / `receiverId` say who
sent it. There is no reconciliation ID on the wire: `context.transactionId`
is the exchange (created by whichever participant starts it) and every
message has a fresh `context.messageId`. Each app keeps its own
name for an exchange (`reconciliations.id`, `recon-<date>T<HHMMSS>Z-<senderId>`
of the participant that started it) and finds it by `transaction_id`.

Each app saves a message, and what it changes, before it sends the ACK, and
keeps every message of an exchange in `reconciliation_messages`: its phase,
the message it answers, the payload and its digest, the signature, and for
its own messages the delivery state and the ACK. The same `messageId` with the
same content (ignoring `context.timestamp`) is acknowledged again and changes
nothing; with different content it is rejected. A message that is not
delivered is sent again by the next send with the same `messageId` and
content; so is the answer to a message the other side repeats. An
`/on_reconcile` that carries `error` is not an answer: the BAP records it
against the message it names and leaves those settlements open.

`message.contracts[]` are Beckn Contract snapshots: the contract `id`, the
minimal `commitments` Beckn requires, and the payment settlement (its `id`)
whose `settlementAttributes` is an `IONSettlementReconciliation`:

| Field | |
|---|---|
| `collectedBy`, `currency`, `status`, `paidAt`, `gatewayRef`, ... | the payment |
| `orderDate`, `dueDate` | the order's creation date (Asia/Jakarta) and the payout due date |
| `orderAmount`, `commission`, `withholdingAmount`, `refundAmount`, `netPayable` | `{value}`, plus `diffValue` (answer minus request) in a disagreeing answer |
| `collections[]` | who collected the buyer's money: `PREPAID` into the PJP, or `COD` by the `collectedBy` party |
| `breakup[]` | the refund, itemized per refund (`referenceId` the refund event's id): `CANCELLATION`, or `RETURN` once delivered |
| `settlementAccounts[]` | the BPP's always; the BAP's when `commission` > 0. Each participant marks its own with `holderId`, `allocationFor` and `allocatedAmount` (its share: the BPP keeps all of `netPayable`, as it has no seller accounts to split it among) |
| `relatedSettlementId`, `adjustmentType`, `recoveryAmount` | an adjustment only (see above) |
| `accord` | `RESPOND` and `FINAL` only: `true` accepts, `false` disputes or leaves it pending (`FINAL`: always `true`) |
| `dueDate` / `dispute` | when `accord` is `true` / `false` (`code`, `field`, `description`) |

The answering side compares every figure: the five amounts (and
`recoveryAmount`), `currency`, `collectedBy`, an adjustment's
`relatedSettlementId` and `adjustmentType`, and the `breakup` entries. A
difference is disputed with the matching code (`COMMISSION_MISMATCH`,
`REFUND_MISMATCH`, `TAX_MISMATCH`, `ADJUSTMENT_MISMATCH`, `OTHER`, ...) and
the amounts carry `diffValue`.

Agreement is **per settlement**. A settlement agreed in a final is `AGREED`
and goes on to SEAM whatever happens to the others; a disputed one is
`DISPUTED`; a pending one (`SETTLEMENT_WINDOW_NOT_REACHED`,
`AWAITING_INFORMATION`) keeps no status and is proposed again later. The
response's `reconciliationStatus` only summarizes: `DISPUTED` when any is
disputed, otherwise `PENDING`. Its `settlementSummary` counts contracts and
settlements by outcome and totals the agreed and unreconciled commission and
net payable; a proposal's adds `orderDayCounts` (its orders per order day, and
how many are not yet reconciled). An `AGREED` settlement is never changed: one
proposed again with other figures is disputed (`OTHER`), and it stays agreed.

On the reconciliation pages the operator ticks what the next proposal
carries -- any contracts that are due or disputed, for one counterparty at a
time, filtered by the contracts' creation date -- and they go out as one new
exchange per order date; a disputed contract moves to it from its old one.
(Called without a selection, Send resends the disputed and now-due pending
settlements of an exchange the participant started -- only those, in the same
exchange: same `transactionId`, new `messageId` -- or else sends everything
due.) RESPOND and FINAL are sent automatically. Each exchange shows its order
date, its step and whether it is waiting for the final, and its settlements
open to show both sides' attributes. Escalation to `/raise` comes later.

The commission is computed from the contract: each offer's buyer finder fee on
its own items still ordered -- a `PERCENT` fee on the unit price (`ITEM_TOTAL`)
or unit total with tax (`ORDER_TOTAL`), an `AMOUNT` per unit -- summed; a fully
cancelled order has none. The result is the price consideration's
`buyerFinderFee.feeAmount`, and a settlement's `commission` equals it, so the two apps compare the commission each copy of the contract
states. An order placed before the commission moved to the offer uses its
`finderFee` by the same rule.

## Examples

One exchange the BPP starts, in the shape the apps build, validated against
the Release 2 `ion-additional.yaml` and the settlement pack:
`examples/on_reconcile.json` (the BPP's `PROPOSE` for the orders of
2026-09-28, with its own account's allocation and the order-day counts),
`examples/reconcile.json` (the BAP's `RESPOND`, accepting every settlement)
and `examples/on_reconcile-final.json` (the BPP's `FINAL`). Each order paid 90,000 (80,000 of items plus PPN) with a 3% finder
fee on the item total:

| Contract | Paid | Refund | Finder fee (BAP) | Net payable (BPP) |
|---|---|---|---|---|
| no changes | 90,000 | 0 | 2,400 | 87,600 |
| 1 of 2 units cancelled | 90,000 | 45,000 | 1,200 | 43,800 |
| returned in full (Rp 200 restocking fee) | 90,000 | 89,800 | 0 | 200 |
| **Summary** | **270,000** | **134,800** | **3,600** | **131,600** |
