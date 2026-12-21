import { useCallback, useEffect, useState } from 'react';
import { Pencil, RefreshCw } from 'lucide-react';

import { adminApi } from './api.js';
import { shortTime } from './domain.js';
import { Alert, Button, Card, ErrorNote, Field, PageHeader, Spinner, Tag } from './ui.jsx';
import { cx, inputClass } from './styles.js';

// Apps: every app that uses ION QR, as qr-service knows them (its Apps API
// through the BAP). An app is added the first time it sends a signed
// network message, or here. A buyer app with a web address (its QR page)
// is offered on the scan page every QR opens; Block takes an app off it,
// refuses its network messages and, for a seller app, stops its QR codes.
// The default app is set by qr-service's settings (TENANT_*).

const blank = { id: '', name: '', web_url: '', logo_url: '' };

// Go field names in qr-service's validation errors, as form keys.
const FIELD = { ID: 'id', id: 'id', Name: 'name', WebURL: 'web_url', LogoURL: 'logo_url' };

function fieldErrors(err) {
  const out = {};
  for (const m of err?.messages || []) {
    const key = FIELD[m.field];
    if (!key) continue;
    const rule = m.vals?.[0];
    out[key] = m.errcode === 'missing' ? 'Required'
      : m.errcode === 'APP_EXISTS' ? 'This app is already registered (it adds itself on its first signed message). Find it in the list and edit it instead.'
      : rule === 'http_url' ? 'Enter an address starting with http:// or https://'
        : rule === 'max' ? 'Too long'
          : key === 'id' ? 'Letters, digits and . _ : - only'
            : m.errcode;
  }
  return out;
}

function Logo({ app }) {
  if (app.logo_url) return <img src={app.logo_url} alt="" referrerPolicy="no-referrer" className="h-10 w-10 shrink-0 rounded-xl object-cover" />;
  const letter = (app.name.match(/[\p{L}\p{N}]/u) || ['?'])[0].toUpperCase();
  return <span aria-hidden="true" className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-brand-soft font-bold text-brand-dark">{letter}</span>;
}

// AppEditor adds an app (editing null) or changes one.
function AppEditor({ editing, onSaved, onCancel }) {
  const [form, setForm] = useState(() => (editing
    ? { id: editing.id, name: editing.name, web_url: editing.web_url || '', logo_url: editing.logo_url || '' }
    : blank));
  const [errors, setErrors] = useState({});
  const [error, setError] = useState(null);
  const [saving, setSaving] = useState(false);
  const set = (k, v) => { setForm(f => ({ ...f, [k]: v })); setErrors(e => ({ ...e, [k]: undefined })); };

  const save = async e => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const input = { name: form.name, web_url: form.web_url, logo_url: form.logo_url };
      const app = editing
        ? await adminApi.apps.update(editing.id, { ...input, active: editing.active })
        : await adminApi.apps.create({ ...input, id: form.id });
      onSaved(app);
    } catch (err) {
      const fe = fieldErrors(err);
      setErrors(fe);
      if (!Object.keys(fe).length) setError(err);
      setSaving(false);
    }
  };

  const input = (k, props) => (
    <input id={`app-${k}`} value={form[k]} onChange={e => set(k, e.target.value)} className={inputClass(errors[k])} {...props} />
  );
  return (
    <Card title={editing ? `Edit ${editing.name}` : 'Add an app'}>
      <form onSubmit={save} className="space-y-4">
        <div className="grid gap-4 md:grid-cols-2">
          <Field label="Network ID" htmlFor="app-id" error={errors.id} hint={editing ? null : 'The app\'s subscriber ID on the network (its bapId or bppId)'}>
            {input('id', { disabled: Boolean(editing), placeholder: 'shop.example.com', autoFocus: !editing, required: true })}
          </Field>
          <Field label="Name" htmlFor="app-name" error={errors.name} hint="Shown to buyers on the scan page">
            {input('name', { placeholder: 'Shop Example', autoFocus: Boolean(editing), required: true, maxLength: 100 })}
          </Field>
          <Field label="Web address" htmlFor="app-web_url" error={errors.web_url} hint="The app's QR page: opened with ?packet_id=…&scan_id=… Empty: not on the scan page">
            {input('web_url', { type: 'url', placeholder: 'https://shop.example.com/qr' })}
          </Field>
          <Field label="Logo" htmlFor="app-logo_url" error={errors.logo_url} hint="Address of a square picture (optional)">
            {input('logo_url', { type: 'url', placeholder: 'https://shop.example.com/logo.png' })}
          </Field>
        </div>
        <ErrorNote error={error} title="Could not save the app" />
        <div className="flex gap-2.5">
          <Button type="submit" busy={saving}>{editing ? 'Save' : 'Add app'}</Button>
          <Button variant="secondary" onClick={onCancel}>Cancel</Button>
        </div>
      </form>
    </Card>
  );
}

export default function Apps() {
  const [state, setState] = useState({ apps: null, error: null, loading: true });
  const [editing, setEditing] = useState(null); // null, 'new' or an app
  const [busy, setBusy] = useState(null);
  const [result, setResult] = useState(null);

  const load = useCallback(signal => {
    setState(s => ({ ...s, loading: true, error: null }));
    adminApi.apps.list(signal)
      .then(d => setState({ apps: d.apps, error: null, loading: false }))
      .catch(error => { if (error.name !== 'AbortError') setState(s => ({ ...s, error, loading: false })); });
  }, []);
  useEffect(() => {
    const ctrl = new AbortController();
    load(ctrl.signal);
    return () => ctrl.abort();
  }, [load]);

  const saved = app => {
    setResult({ tone: 'success', title: `${editing === 'new' ? 'Added' : 'Saved'} ${app.name}${app.on_scan_page ? ': on the scan page' : ''}` });
    setEditing(null);
    load();
  };

  const toggle = async app => {
    if (app.active && !window.confirm(`Block ${app.name}? It leaves the scan page and its network messages are refused. If it is a seller app, its QR codes stop working.`)) return;
    setBusy(app.id);
    setResult(null);
    try {
      const updated = await adminApi.apps.update(app.id, { name: app.name, web_url: app.web_url, logo_url: app.logo_url, active: !app.active });
      setResult({ tone: 'success', title: `${updated.name} is ${updated.active ? 'active again' : 'blocked'}` });
      load();
    } catch (err) {
      setResult({ tone: 'error', title: err.message });
    } finally { setBusy(null); }
  };

  const apps = state.apps || [];
  const shown = apps.filter(a => a.on_scan_page).length;
  return (
    <div className="space-y-[14px]">
      <PageHeader title="Apps"
        actions={<>
          <Button variant="secondary" onClick={() => load()} busy={state.loading} aria-label="Refresh"><RefreshCw className="w-4 h-4" /></Button>
          <Button onClick={() => { setResult(null); setEditing('new'); }} disabled={editing === 'new'}>Add an app</Button>
        </>}>
        Every app that uses ION QR. Buyers who scan a QR choose one of the apps on the scan page.
      </PageHeader>

      {result && <Alert tone={result.tone} title={result.title} onClose={() => setResult(null)} />}
      {editing && <AppEditor key={editing === 'new' ? 'new' : editing.id} editing={editing === 'new' ? null : editing} onSaved={saved} onCancel={() => setEditing(null)} />}
      <ErrorNote error={state.error} title="Could not load apps" />

      {state.loading && !state.apps ? (
        <div className="flex justify-center py-16 text-grey"><Spinner className="w-6 h-6" /></div>
      ) : state.apps && (
        <Card bodyClassName="px-[18px] pb-1.5 pt-[18px]">
          <div className="relative overflow-x-auto">
            <table className="w-full min-w-[760px] text-left text-sm">
              <thead className="text-xs font-semibold text-grey">
                <tr>
                  <th className="pb-2.5 pr-3 font-semibold">App</th>
                  <th className="pb-2.5 pr-3 font-semibold">Web address</th>
                  <th className="pb-2.5 pr-3 font-semibold">Scan page</th>
                  <th className="pb-2.5 pr-3 font-semibold">Added</th>
                  <th className="pb-2.5 text-right font-semibold"><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody>
                {apps.map(app => (
                  <tr key={app.id} className="border-t border-line">
                    <td className="py-3.5 pr-3">
                      <div className="flex items-center gap-3">
                        <Logo app={app} />
                        <div className="min-w-0">
                          <p className="font-bold text-ink">{app.name}</p>
                          <div className="mt-0.5 flex flex-wrap items-center gap-1.5"><Tag>{app.id}</Tag>{app.default && <span className="text-xs text-grey">default app</span>}</div>
                        </div>
                      </div>
                    </td>
                    <td className="max-w-[260px] truncate py-3.5 pr-3 text-[13px] text-grey">{app.web_url || '—'}</td>
                    <td className="py-3.5 pr-3">
                      <span className={cx('inline-flex items-center rounded-full px-2.5 py-1 text-xs font-bold',
                        !app.active ? 'bg-rose-50 text-rose-700' : app.on_scan_page ? 'bg-brand-soft text-brand-dark' : 'bg-mist text-grey')}>
                        {!app.active ? 'Blocked' : app.on_scan_page ? 'Shown' : 'Not shown'}
                      </span>
                    </td>
                    <td className="py-3.5 pr-3 text-[13px] text-grey">{shortTime(app.created_at)}</td>
                    <td className="py-3.5">
                      {app.default ? (
                        <p className="text-right text-xs text-grey">Set by qr-service settings</p>
                      ) : (
                        <div className="flex justify-end gap-1.5">
                          <Button size="sm" variant="secondary" onClick={() => { setResult(null); setEditing(app); }}><Pencil className="w-3.5 h-3.5" /> Edit</Button>
                          <Button size="sm" className="w-[92px]" variant={app.active ? 'warning' : 'success'} busy={busy === app.id} onClick={() => toggle(app)}>
                            {app.active ? 'Block' : 'Unblock'}
                          </Button>
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
      {state.apps && <p className="text-[13px] text-grey">{shown} of {apps.length} {apps.length === 1 ? 'app is' : 'apps are'} on the scan page. An app is shown when it is active and has a web address.</p>}
    </div>
  );
}
