// Transaction lab flows. Each step points at a repository example; only the explanation is written here.
const sf = n => `storefront/${n}`, cx = n => `cancellation/${n}`;
const s = (ex, from, purpose, change, lesson) => ({ ex, from, purpose, change, lesson });
export const FLOWS = {
  order: { title: 'Normal order', steps: [
    s(sf('catalog_publish'), 'BPP', 'The seller publishes its catalogue so buyer apps can crawl it.', 'Catalogue is available. No order exists.', 'catalog'),
    s(sf('select'), 'BAP', 'The buyer asks for a quote on chosen items.', 'Buyer stores a pending quote. Contract DRAFT.', 'two-sided'),
    s(sf('on_select'), 'BPP', 'The seller returns price, tax, delivery options and SLA.', 'Quote received. Still no order.', 'async'),
    s(sf('init'), 'BAP', 'The buyer gives delivery details and chooses how to pay.', 'Settlement DRAFT, payment PENDING.', 'buyer'),
    s(sf('on_init'), 'BPP', 'The seller returns final terms and payment instructions.', 'Payment instructions available.', 'seller'),
    s(sf('confirm'), 'BAP', 'The buyer commits, stating the payment status.', 'Buyer marks the order pending confirmation.', 'async'),
    s(sf('on_confirm'), 'BPP', 'The seller creates the order and returns its ID.', 'Contract ACTIVE, performance PLANNED.', 'async'),
    s(sf('status'), 'BAP', 'Optional poll for the current state.', 'No state change.', 'state'),
    s(sf('on_status_PACKED'), 'BPP', 'The order is packed.', 'Performance PLANNED → PACKED.', 'state'),
    s(sf('on_status_DISPATCHED'), 'BPP', 'The courier has the parcel.', 'PACKED → DISPATCHED. Tracking details added.', 'state'),
    s(sf('track'), 'BAP', 'The buyer asks for live tracking.', 'No state change.', 'two-sided'),
    s(sf('on_track'), 'BPP', 'The seller returns tracking details.', 'Tracking shown to the buyer.', 'two-sided'),
    s(sf('on_status_OUT_FOR_DELIVERY'), 'BPP', 'Last-mile delivery has started.', 'DISPATCHED → OUT_FOR_DELIVERY.', 'state'),
    s(sf('on_status_DELIVERED'), 'BPP', 'The parcel has arrived.', 'DELIVERED. Contract COMPLETE; commitments CLOSED.', 'state'),
    s(sf('rate'), 'BAP', 'The buyer rates the order.', 'Rating recorded.', 'buyer'),
    s(sf('on_rate'), 'BPP', 'The seller acknowledges the rating.', 'No state change.', 'buyer'),
    s(sf('on_reconcile'), 'BPP', 'The seller proposes the settlement figures when they fall due.', 'Settlement under reconciliation.', 'support'),
    s(sf('reconcile'), 'BAP', 'The buyer side agrees or disputes each settlement.', 'Pending until the figures are reaffirmed.', 'support'),
    s(sf('on_reconcile_final'), 'BPP', 'The seller reaffirms the agreed figures.', 'Agreed settlements go to SEAM and payout.', 'support')] },
  'cancel-preview': { title: 'Cancellation preview', steps: [
    s(cx('cancel_preview'), 'BAP', 'The buyer asks what cancelling would cost. context.try is true.', 'Nothing changes.', 'changes'),
    s(cx('on_cancel_preview'), 'BPP', 'The seller shows the contract as it would be.', 'Nothing is saved.', 'changes')] },
  cancel: { title: 'Full cancellation', steps: [
    s(cx('cancel'), 'BAP', 'The buyer cancels the whole order.', 'Cancellation requested.', 'changes'),
    s(cx('on_cancel'), 'BPP', 'The seller applies it, with refund and fee.', 'Contract CANCELLED; commitments CLOSED; performance CANCELLED.', 'changes')] },
  'cancel-partial': { title: 'Partial cancellation', steps: [
    s(cx('cancel_partial'), 'BAP', 'The buyer cancels some commitments only.', 'Cancellation requested.', 'changes'),
    s(cx('on_cancel_partial'), 'BPP', 'The seller reprices what remains.', 'Contract stays ACTIVE; cancelled lines CLOSED.', 'changes')] },
  'cancel-rejected': { title: 'Refused cancellation', steps: [
    s(cx('cancel'), 'BAP', 'The buyer asks to cancel.', 'Cancellation requested.', 'changes'),
    s(cx('on_cancel_rejected'), 'BPP', 'The policy does not allow it, so the callback carries error.', 'Nothing changes. This messageId is finished.', 'async')] },
  'cancel-seller': { title: 'Seller cancellation', steps: [
    s(cx('on_update_seller_cancellation'), 'BPP', 'The seller cannot supply and tells the buyer unasked.', 'Contract or lines cancelled; no buyer fee.', 'changes')] },
  update: { title: 'Order update', steps: [
    s(sf('update_preview'), 'BAP', 'Preview a change. context.try is true.', 'Nothing changes.', 'changes'),
    s(sf('on_update_preview'), 'BPP', 'The outcome if the change were made.', 'Nothing is saved.', 'changes'),
    s(sf('update'), 'BAP', 'Commit the change.', 'Change requested.', 'changes'),
    s(sf('on_update'), 'BPP', 'The updated contract.', 'Contract updated.', 'changes')] },
  grievance: { title: 'Grievance', steps: [
    s(sf('support_OPENED'), 'BAP', 'The buyer opens a grievance.', 'Case OPENED.', 'support'),
    s(sf('on_support_ACKNOWLEDGED'), 'BPP', 'The seller acknowledges.', 'Case acknowledged.', 'support'),
    s(sf('on_support_RESOLUTION_PROPOSED'), 'BPP', 'The seller proposes a resolution.', 'Proposal awaiting decision.', 'support'),
    s(sf('support_RESOLUTION_DECIDED'), 'BAP', 'The buyer accepts or rejects it.', 'Decision recorded. No money has moved.', 'support'),
    s(sf('on_support_ACTION_COMPLETED'), 'BPP', 'The seller reports the actions carried out.', 'Actions executed.', 'support'),
    s(sf('on_support_RESOLVED'), 'BPP', 'The seller marks the case resolved.', 'RESOLVED, subject to the objection period.', 'support')] },
  reconciliation: { title: 'Reconciliation', steps: [
    s(sf('on_reconcile'), 'BPP', 'The seller proposes figures for a delivered order.', 'Awaiting agreement.', 'support'),
    s(sf('reconcile'), 'BAP', 'Agreement or dispute, per settlement.', 'Pending until the figures are reaffirmed.', 'support'),
    s(sf('on_reconcile_final'), 'BPP', 'The seller reaffirms the accepted figures.', 'Agreed settlements proceed to payout.', 'support')] }
};

// Failure injection. Each scenario: what is injected, what happens, the response choices and the right one.
export const FAILURES = [
  { id: 'delay', name: 'Delayed message', what: 'The message arrives minutes after its timestamp, beyond context.ttl.', answer: 1,
    choices: ['Apply it, age never matters', 'Treat it as expired (the receiver SHOULD reject it), and recover the state by asking or retrying', 'Delete the order'], why: 'The Context schema says a receiver SHOULD reject a message whose timestamp plus ttl has passed.' },
  { id: 'missing', name: 'Missing message', what: 'The message is never delivered.', answer: 2,
    choices: ['Assume success', 'Assume failure', 'Keep the state pending, then follow up after your timeout'], why: 'Silence tells you nothing about what the other side did.' },
  { id: 'duplicate', name: 'Duplicate message', what: 'The same message is delivered twice.', answer: 0,
    choices: ['ACK it and do not repeat the business action', 'Process it again', 'Close the transaction'], why: 'The first ACK may have been lost.' },
  { id: 'invalid', name: 'Invalid payload', what: 'context.messageId has been removed.', answer: 1,
    choices: ['Guess the messageId', 'NACK it and change no state', 'ACK and ignore'], why: 'It cannot be correlated or deduplicated.' },
  { id: 'signature', name: 'Broken signature', what: 'One byte of the body changed after signing.', answer: 2,
    choices: ['Process it if the JSON is valid', 'Re-sign it yourself', 'Reject it with 401 NACK before processing'], why: 'Sender or content can no longer be trusted.' },
  { id: 'txn', name: 'Wrong transactionId', what: 'The message carries a transactionId you have never seen.', answer: 1,
    choices: ['Create a new order from it', 'Do not apply it to any order; reject or log it for investigation', 'Apply it to your newest order'], why: 'Never guess which order a message belongs to.' },
  { id: 'order', name: 'Out of order', what: 'An earlier state arrives after a later one.', answer: 0,
    choices: ['Keep the later state and record the late message', 'Move the order backwards', 'Cancel the order'], why: 'Check every move against the state machine.' }
];
