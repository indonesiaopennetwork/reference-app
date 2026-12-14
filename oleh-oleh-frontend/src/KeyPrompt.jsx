import { KeyRound } from 'lucide-react';
import { useState } from 'react';

import { setConsoleKey } from './auth.js';
import { checkConsoleKey } from './qr/api.js';
import { Button } from './qr/ui.jsx';

// KeyPrompt opens the console in access-key mode (the /qr-console/ URL,
// config.accessMode 'key'): instead of a Zitadel login, the user types the
// shared access key, the BAP's QR_CONSOLE_KEY. It is checked against the BAP
// before being kept for this browser session.
export default function KeyPrompt() {
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit(e) {
    e.preventDefault();
    const value = key.trim();
    if (!value) return;
    setBusy(true);
    setError('');
    try {
      if (await checkConsoleKey(value)) {
        setConsoleKey(value);
        window.location.reload();
        return;
      }
      setError('Wrong access key.');
    } catch (err) {
      setError(err.message);
    }
    setBusy(false);
  }

  return (
    <div className="relative flex min-h-screen items-center justify-center px-6">
      <div aria-hidden className="dot-grid" />
      <form onSubmit={submit}
        className="relative w-full max-w-sm rounded-[20px] border border-line bg-white p-8 shadow-[0_14px_40px_rgba(26,43,76,0.06)]">
        <div className="mb-6 flex items-center gap-3.5">
          <span className="font-display text-2xl font-extrabold tracking-[-0.04em] text-navy">ION</span>
          <span className="border-l border-line pl-3.5 text-xs font-bold uppercase tracking-[0.1em] text-accent">Oleh-oleh</span>
        </div>
        <label htmlFor="console-key" className="mb-2 block text-sm font-semibold text-navy">Access key</label>
        <input id="console-key" type="password" autoComplete="current-password" autoFocus
          value={key} onChange={e => setKey(e.target.value)}
          className="mb-3 w-full rounded-xl border border-line px-4 py-2.5 text-sm text-navy outline-none focus:border-navy" />
        {error && <p role="alert" className="mb-3 text-sm text-rose-600">{error}</p>}
        <Button type="submit" busy={busy} disabled={!key.trim()} className="w-full">
          <KeyRound className="h-4 w-4" /> Open console
        </Button>
      </form>
    </div>
  );
}
