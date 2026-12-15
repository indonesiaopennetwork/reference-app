import { KeyRound } from 'lucide-react';
import { useState } from 'react';

import { setConsoleKey } from './auth.js';
import { checkConsoleKey } from './qr/api.js';
import { Button } from './qr/ui.jsx';
import jadestaLogo from './assets/jadesta.jpg';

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
    <div className="flex min-h-screen items-center justify-center bg-mist px-6">
      <form onSubmit={submit} className="w-full max-w-sm rounded-2xl border border-line bg-white p-8">
        <div className="mb-6 flex flex-col gap-2">
          <img src={jadestaLogo} alt="Jadesta" width="56" height="56" className="h-14 w-14 rounded-xl" />
          <span className="font-display text-[13px] font-bold text-brand">ION QR Studio</span>
        </div>
        <label htmlFor="console-key" className="mb-1.5 block text-[13px] font-semibold text-ink">Access key</label>
        <input id="console-key" type="password" autoComplete="current-password" autoFocus
          value={key} onChange={e => setKey(e.target.value)}
          className="mb-3 block min-h-[44px] w-full rounded-[10px] border border-edge px-3 text-sm text-ink outline-none focus:border-navy" />
        {error && <p role="alert" className="mb-3 text-[13px] text-rose-700">{error}</p>}
        <Button type="submit" busy={busy} disabled={!key.trim()} className="w-full">
          <KeyRound className="h-4 w-4" /> Open the Studio
        </Button>
      </form>
    </div>
  );
}
