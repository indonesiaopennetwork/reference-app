import { runLab } from './runner.js';
// Learning code never needs the network.
for (const k of ['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource']) self[k] = undefined;
self.onmessage = ({ data }) => self.postMessage(runLab(data.id, data.code, data.examples));
self.postMessage('ready');
