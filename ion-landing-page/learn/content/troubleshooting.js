// Symptom first. Each entry: [symptom, likely cause, what to do, lesson id].
export const TROUBLE = [
  ['Messages are not arriving', [
    ['Connection refused, or no ACK at all', 'The address is wrong or unreachable.', 'Check context.bapUri or bppUri and your routing target. A local app needs a public address or tunnel.', 'debugging'],
    ['ONIX says “no routing rules found for …”', 'Your routing file has no rule for that version or action.', 'Add or correct the rule for the version and endpoint in the message.', 'onix'],
    ['ACK received, but no callback', 'The other side has not answered, or your receiver refused the callback.', 'Read your own receiver and ONIX logs first. Then ask with /status, or contact the other participant. Do not mark the order failed or confirmed by guessing.', 'async']]],
  ['Messages are refused', [
    ['401 with an AUT_ code', 'Authentication failed: key, registry record, clock, or the body changed after signing.', 'Check the keyId against the registry record, the server clock, and whether a proxy rewrites the body.', 'signatures'],
    ['400 with an SCH_ code', 'The message does not match the schema.', 'Read the path in the error. Check required fields, extra fields, allowed values, and which release your schema links point to.', 'validation'],
    ['A callback with an error block', 'A business refusal, such as a stock or price problem.', 'Read error.code and error.message. Signing and routing are not the problem.', 'debugging']]],
  ['Orders look wrong', [
    ['The same callback is processed twice', 'Duplicates are expected.', 'Record the message IDs you have handled. ACK a repeat and change nothing.', 'state'],
    ['A callback matches no request', 'Wrong transactionId or messageId, or an unsolicited update.', 'Compare transactionId, messageId and action together. Only some actions may arrive unasked.', 'state'],
    ['Totals do not add up', 'The quote and its breakup disagree.', 'Add the breakup lines and compare with the total before you send or accept the quote.', 'seller']]]
];
export const ERROR_PREFIXES = [['CTX_', 'context'], ['NET_', 'network'], ['AUT_', 'authentication'], ['SCH_', 'schema'], ['POL_', 'policy'], ['BIZ_', 'business'], ['DOM_', 'domain']];
