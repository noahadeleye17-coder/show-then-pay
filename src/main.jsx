import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ArrowDownLeft, ArrowUpRight, Check, CheckCircle2, CircleDollarSign, ClipboardCheck, FileCheck2, FileText, FolderOpen, Layers3, LockKeyhole, RotateCcw, Wallet, XCircle } from 'lucide-react';
import { DiscoverButton } from './components/discover-button.tsx';
import './styles.css';

const number = value => new Intl.NumberFormat('en-US').format(value);
const initialForm = { title: 'Customer list delivery', amount: '120', columns: 'name, email', minRows: '2', maxRows: '10', uniqueEmails: true, validEmails: true };

async function api(path, body) {
  const response = await fetch(path, body === undefined ? undefined : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Request failed.');
  return data;
}

function Brand() {
  return <div className="brand"><span className="brand-mark" aria-hidden="true"><Layers3 size={23} strokeWidth={2.1} /></span><span>Show, Then Pay</span></div>;
}

function Balance({ state }) {
  const locked = state.deals.filter(deal => deal.status === 'locked').reduce((sum, deal) => sum + deal.amount, 0);
  const metrics = [
    { label: 'Buyer balance', value: state.buyer, icon: Wallet, caption: 'Available credits' },
    { label: 'In escrow', value: locked, icon: LockKeyhole, caption: 'Reserved for delivery' },
    { label: 'Worker balance', value: state.worker, icon: CircleDollarSign, caption: 'Released credits' },
  ];
  return <section className="balance-band" aria-label="Credit balances">{metrics.map(({ label, value, icon: Icon, caption }) => <div className="metric" key={label}>
    <div className="metric-label"><Icon size={18} /> {label}</div><div className="metric-value">{number(value)} <span>CR</span></div><div className="metric-caption">{caption}</div>
  </div>)}</section>;
}

function DealForm({ state, onCreate, busy }) {
  const [form, setForm] = useState(initialForm);
  const update = event => { const { name, value, checked, type } = event.target; setForm(old => ({ ...old, [name]: type === 'checkbox' ? checked : value })); };
  function submit(event) {
    event.preventDefault();
    onCreate({ title: form.title, amount: Number(form.amount), checks: { columns: form.columns.split(',').map(s => s.trim()).filter(Boolean), minRows: Number(form.minRows), maxRows: Number(form.maxRows), uniqueEmails: form.uniqueEmails, validEmails: form.validEmails } });
  }
  return <section className="panel">
    <div className="panel-heading"><span className="section-icon"><LockKeyhole size={19} /></span><div><div className="eyebrow">Step 01</div><h2>Set up escrow</h2></div></div>
    <p className="panel-intro">Reserve pretend credits and define the checks for the delivery.</p>
    <form onSubmit={submit}>
      <div className="field-grid two"><label>Deal name<input name="title" value={form.title} onChange={update} maxLength={100} required /></label><label>Credits to lock<input name="amount" type="number" min="1" max={state.buyer} value={form.amount} onChange={update} required /></label></div>
      <div className="form-divider" />
      <div className="subheading"><ClipboardCheck size={17} /> Acceptance checks</div>
      <label>Required columns <span className="hint">Comma-separated</span><input name="columns" value={form.columns} onChange={update} placeholder="name, email" /></label>
      <div className="field-grid two row-fields"><label>Minimum rows<input name="minRows" type="number" min="0" max="100000" value={form.minRows} onChange={update} required /></label><label>Maximum rows<input name="maxRows" type="number" min={form.minRows} max="100000" value={form.maxRows} onChange={update} required /></label></div>
      <div className="checks"><label className="check-option"><input type="checkbox" name="uniqueEmails" checked={form.uniqueEmails} onChange={update} /> No duplicate emails</label><label className="check-option"><input type="checkbox" name="validEmails" checked={form.validEmails} onChange={update} /> Valid email format</label></div>
      <div className="form-actions"><button className="primary" type="submit" disabled={busy || state.buyer < 1}><LockKeyhole size={17} /> Lock credits</button><span className="action-note">No real money involved</span></div>
    </form>
  </section>;
}

function Delivery({ deal, mode, onDeliver, busy }) {
  const [sample, setSample] = useState('passing');
  const phase = deal.watch?.state ?? 'watching';
  return <section className="panel">
    <div className="panel-heading"><span className="section-icon"><FolderOpen size={19} /></span><div><div className="eyebrow">Step 02</div><h2>Verify delivery</h2></div></div>
    <p className="panel-intro"><strong>{deal.title}</strong> has {number(deal.amount)} credits locked. The agent checks its Inbox automatically.</p>
    <div className="criteria-summary"><span>{deal.checks.minRows}–{deal.checks.maxRows} rows</span><span>{deal.checks.columns.length} required columns</span>{deal.checks.uniqueEmails && <span>Unique emails</span>}{deal.checks.validEmails && <span>Email format</span>}</div>
    <div className="watch-note"><strong>{phase === 'checking' ? 'Checking delivery' : phase === 'retrying' ? 'Retrying' : phase === 'waiting' ? 'Waiting for a valid file' : 'Watching Inbox'}</strong>
      <p>{deal.watch?.message ?? 'Expected filename'}</p><code>{deal.id}.csv</code></div>
    {mode === 'demo' && <form onSubmit={event => { event.preventDefault(); onDeliver(deal.id, sample); }}>
      <label>Simulate an Inbox delivery<select value={sample} onChange={event => setSample(event.target.value)}><option value="passing">Passing CSV · 3 unique emails</option><option value="failing">Failing CSV · duplicate and invalid email</option></select></label>
      <div className="form-actions"><DiscoverButton label={busy ? 'Sending…' : 'Send demo CSV'} className="run-button" onClick={event => { if (!busy) event.currentTarget.form?.requestSubmit(); }} /></div>
    </form>}
  </section>;
}

function Receipt({ deal, mode }) {
  if (!deal?.receipt) return <div className="empty-receipt"><div className="receipt-art" aria-hidden="true"><FileText size={29} strokeWidth={1.5} /><span><Check size={13} /></span></div><h3>No receipts yet</h3><p>Once a delivery is checked, its verdict and credit movement will appear here.</p></div>;
  const receipt = deal.receipt;
  return <div className="receipt-detail"><div className="receipt-title"><strong>{deal.title}</strong><Status status={deal.status} /></div>
    <div className="receipt-checks">{receipt.report.checks.map(check => <div key={check.name}>{check.passed ? <CheckCircle2 size={16} /> : <XCircle size={16} />} <span>{check.name}</span><small>{check.passed ? 'Pass' : 'Fail'}</small></div>)}</div>
    <p className="receipt-location">Saved to {mode === 'box' ? `Box Receipts · ${deal.receiptLocation?.replace('receipt:', '')}` : 'local demo receipts'}</p>
    <a className="download" href={`/api/deals/${deal.id}/receipt`} download>Download receipt <ArrowUpRight size={14} /></a>
  </div>;
}

function Status({ status }) {
  return <span className={`status ${status}`}>{status === 'locked' ? 'Locked' : status === 'released' ? 'Released' : 'Refunded'}</span>;
}

function App() {
  const [state, setState] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [selected, setSelected] = useState(null);
  const [viewReceipt, setViewReceipt] = useState(null);
  const [creating, setCreating] = useState(false);
  async function refresh() { setState(await api('/api/state')); }
  useEffect(() => {
    refresh().catch(err => setError(err.message));
    const timer = setInterval(() => { refresh().catch(() => {}); }, 2500);
    return () => clearInterval(timer);
  }, []);
  async function action(fn) {
    setBusy(true); setError('');
    try { await fn(); await refresh(); } catch (err) { setError(err.message); } finally { setBusy(false); }
  }
  const create = payload => action(async () => { const deal = await api('/api/deals', payload); setSelected(deal.id); setCreating(false); });
  const deliver = (id, sample) => action(async () => { await api('/api/demo/deliver', { dealId: id, sample }); setViewReceipt(id); });
  const active = creating ? null : state?.deals.find(deal => deal.id === selected && deal.status === 'locked') ?? state?.deals.find(deal => deal.status === 'locked');
  const receipt = state?.deals.find(deal => deal.id === viewReceipt && deal.receipt) ?? state?.deals.find(deal => deal.receipt);
  return <><header className="topbar"><div className="top-inner"><Brand /><div className="top-meta"><span className="event-label">Hack-mas 2026</span><span className="top-divider" /><span className="mode"><i />{state?.mode === 'box' ? 'Box connected' : 'Local demo'}</span></div></div></header>
    <main className="workspace"><div className="page-heading"><div><div className="eyebrow page-kicker"><span /> Escrow agent</div><h1>Escrow workspace</h1><p>Lock credits, verify a CSV, and settle with a receipt.</p></div>
      <div className="heading-actions">{active && <button className="reset" onClick={() => setCreating(true)}>New deal</button>}{state?.mode === 'demo' && <button className="reset" disabled={busy} onClick={() => { if (window.confirm('Reset all local demo balances and deals?')) action(async () => { await api('/api/reset', {}); setSelected(null); setViewReceipt(null); setCreating(false); }); }}><RotateCcw size={15} /> Reset demo</button>}</div>
    </div>
    {error && <div className="error" role="alert">{error}</div>}
    {state ? <><Balance state={state} /><div className="content-grid"><div>{active ? <Delivery key={active.id} deal={active} mode={state.mode} onDeliver={deliver} busy={busy} /> : <DealForm state={state} onCreate={create} busy={busy} />}</div>
      <aside className="panel activity-panel"><div className="panel-heading"><span className="section-icon secondary"><FileCheck2 size={19} /></span><div><div className="eyebrow">Step 03</div><h2>Receipts & activity</h2></div></div>
        <Receipt deal={receipt} mode={state.mode} />
        {state.deals.length > 0 && <div className="history"><div className="subheading">Deal history</div>{state.deals.map(deal => <button key={deal.id} className="history-row" onClick={() => { if (deal.status === 'locked') { setSelected(deal.id); setCreating(false); } else setViewReceipt(deal.id); }}><span className="history-icon">{deal.status === 'released' ? <ArrowUpRight size={16} /> : deal.status === 'refunded' ? <ArrowDownLeft size={16} /> : <LockKeyhole size={16} />}</span><span className="history-name">{deal.title}<small>{number(deal.amount)} credits</small></span><Status status={deal.status} /></button>)}</div>}
      </aside></div></> : <p>Loading workspace…</p>}
    <footer>Show, Then Pay <span>·</span> Pretend-credit escrow demo</footer></main></>;
}

createRoot(document.getElementById('root')).render(<App />);
