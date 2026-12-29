import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ArrowDownLeft, ArrowUpRight, Check, CheckCircle2, CircleDollarSign, ClipboardCheck, FileCheck2, FileText, FolderOpen, Layers3, LockKeyhole, RotateCcw, Wallet, XCircle } from 'lucide-react';
import { DiscoverButton } from './components/discover-button.tsx';
import './styles.css';

const number = value => new Intl.NumberFormat('en-US').format(value);
const defaultSampleCsv = `name,email
Ada,ada@acme.com
Lin,lin@partner.org
Sam,sam@acme.com
Dup,ada@acme.com
Broken,not-an-email
Outsider,out@spam.example
Missing,`;
const defaultLabels = ['good', 'good', 'good', 'bad', 'bad', 'bad', 'bad'];
const statusLabels = { draft: 'Awaiting approval', locked: 'Locked', released: 'Released', refunded: 'Refunded' };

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

function Status({ status }) {
  return <span className={`status ${status}`}>{statusLabels[status] || status}</span>;
}

function RuleList({ rules, explanations, unexplainedBadRows = [] }) {
  const hasRules = rules && (rules.requiredColumns?.length || rules.minContacts > 0 || rules.emailFormat || rules.uniqueEmails || rules.allowedDomains?.length || rules.blockedDomains?.length);
  return <div className="rule-block">
    {!hasRules && <p className="muted">No enforceable rules were inferred from these examples.</p>}
    {explanations?.length > 0 && <div className="rule-list">
      {explanations.map((item, index) => <div className="rule-card" key={`${item.rule}-${index}`}>
        <span className="rule-number">{index + 1}</span>
        <div><strong>{item.title}</strong><p>{item.detail}</p>
          {item.evidenceRows?.length > 0 && <small>Example row(s): {item.evidenceRows.join(', ')}</small>}
        </div>
      </div>)}
    </div>}
    {unexplainedBadRows.length > 0 && <div className="warning-box" role="status">
      <strong>Examples do not explain some bad labels</strong>
      {unexplainedBadRows.map(item => <p key={item.row}>{item.message}</p>)}
    </div>}
  </div>;
}

function TeachPanel({
  state, busy, title, setTitle, amount, setAmount, minContacts, setMinContacts, sampleCsv, setSampleCsv, headers, rows, labels, setLabels,
  preview, setPreview, onLoadRows, onInfer, onCreate,
}) {
  function mark(index, label) {
    setLabels(old => old.map((value, position) => position === index ? label : value));
  }
  return <section className="panel">
    <div className="panel-heading"><span className="section-icon"><ClipboardCheck size={19} /></span><div><div className="eyebrow">Step 01</div><h2>Teach by example</h2></div></div>
    <p className="panel-intro">Paste sample rows and mark each one good or bad. The referee turns your labels into fixed rules, with no model or API key.</p>
    <div className="field-grid three">
      <label>Deal name<input value={title} onChange={event => setTitle(event.target.value)} maxLength={100} /></label>
      <label>Credits to lock<input type="number" min="1" max={state.buyer} value={amount} onChange={event => setAmount(event.target.value)} /></label>
      <label>Minimum contacts<input type="number" min="1" max="100000" value={minContacts} onChange={event => { setMinContacts(event.target.value); setPreview(null); }} /></label>
    </div>
    <label className="sample-field">Sample CSV
      <textarea value={sampleCsv} onChange={event => { setSampleCsv(event.target.value); setPreview(null); }} rows={8} spellCheck="false" />
    </label>
    <div className="inline-actions">
      <button className="secondary" type="button" disabled={busy} onClick={() => onLoadRows(sampleCsv)}>Load sample rows</button>
      <span className="action-note">Mark each row Good or Bad below.</span>
    </div>
    {rows.length > 0 ? <div className="table-wrap">
      <table className="sample-table">
        <thead><tr><th>Row</th>{headers.map(header => <th key={header}>{header}</th>)}<th>Label</th></tr></thead>
        <tbody>{rows.map((row, index) => {
          const label = labels[index] ?? 'good';
          return <tr key={index} className={label === 'good' ? 'row-good' : 'row-bad'}>
            <td>{index + 2}</td>
            {headers.map((header, columnIndex) => <td key={header}>{row[columnIndex] ?? ''}</td>)}
            <td><div className="label-toggle" role="group" aria-label={`Row ${index + 2} label`}>
              <button type="button" className={label === 'good' ? 'active good' : ''} aria-pressed={label === 'good'} onClick={() => mark(index, 'good')}>Good</button>
              <button type="button" className={label === 'bad' ? 'active bad' : ''} aria-pressed={label === 'bad'} onClick={() => mark(index, 'bad')}>Bad</button>
            </div></td>
          </tr>;
        })}</tbody>
      </table>
    </div> : <p className="muted">Load a sample CSV to see rows here.</p>}
    <div className="form-actions">
      <button className="secondary" type="button" disabled={busy || !rows.length} onClick={onInfer}>Infer rules</button>
      {preview && <DiscoverButton label={busy ? 'Saving...' : 'Send rules for approval'} className="run-button" onClick={() => { if (!busy) onCreate(); }} />}
      {!preview && <span className="action-note">Infer rules first so you can review them.</span>}
    </div>
    {preview && <div className="preview-box">
      <div className="subheading"><CheckCircle2 size={17} /> Inferred rules in plain words</div>
      <RuleList rules={preview.rules} explanations={preview.explanations} unexplainedBadRows={preview.unexplainedBadRows} />
    </div>}
  </section>;
}

function ApprovalPanel({ deal, busy, onApprove }) {
  const buyer = Boolean(deal.approvals?.buyer);
  const worker = Boolean(deal.approvals?.worker);
  return <section className="panel">
    <div className="panel-heading"><span className="section-icon"><FileCheck2 size={19} /></span><div><div className="eyebrow">Step 02</div><h2>Approve the rules</h2></div></div>
    <p className="panel-intro"><strong>{deal.title}</strong> is waiting for both sides. {number(deal.amount)} credits lock only after buyer and worker approve these exact rules.</p>
    <RuleList rules={deal.rules} explanations={deal.explanations} unexplainedBadRows={deal.unexplainedBadRows} />
    <div className="approval-grid">
      <div className={`approval-card ${buyer ? 'approved' : ''}`}>
        <div className="approval-role">Buyer</div>
        <strong>{buyer ? 'Approved' : 'Waiting for approval'}</strong>
        {buyer ? <small>{deal.approvalsAt?.buyer ? new Date(deal.approvalsAt.buyer).toLocaleString() : 'Recorded'}</small>
          : <DiscoverButton label={busy ? 'Working...' : 'Approve as buyer'} className="run-button compact-button" onClick={() => { if (!busy) onApprove(deal.id, 'buyer'); }} />}
      </div>
      <div className={`approval-card ${worker ? 'approved' : ''}`}>
        <div className="approval-role">Worker</div>
        <strong>{worker ? 'Approved' : 'Waiting for approval'}</strong>
        {worker ? <small>{deal.approvalsAt?.worker ? new Date(deal.approvalsAt.worker).toLocaleString() : 'Recorded'}</small>
          : <DiscoverButton label={busy ? 'Working...' : 'Approve as worker'} className="run-button compact-button" onClick={() => { if (!busy) onApprove(deal.id, 'worker'); }} />}
      </div>
    </div>
    <p className="action-note">No credits are reserved until both approvals are recorded. There is no login in this demo: the buttons simply record the buyer and worker roles.</p>
  </section>;
}

function AttemptMeter({ deal }) {
  const attempts = deal.attempts ?? [];
  return <div className="attempt-meter" aria-label="Delivery attempts">
    {[1, 2, 3].map(position => {
      const record = attempts[position - 1];
      const stateClass = record ? (record.outcome === 'released' ? 'passed' : 'failed') : (position === attempts.length + 1 ? 'current' : '');
      return <div className={`attempt-step ${stateClass}`} key={position}>
        <span>Attempt {position}</span>
        <strong>{record ? (record.outcome === 'released' ? 'Passed' : record.outcome === 'refunded' ? 'Final fail' : 'Needs fix') : position === attempts.length + 1 ? 'Next' : 'Waiting'}</strong>
      </div>;
    })}
  </div>;
}

function FixList({ receipt }) {
  if (!receipt?.report?.issues?.length) return null;
  const remaining = receipt.attemptsRemaining ?? Math.max(0, 3 - (receipt.attempt ?? 3));
  return <div className="fix-list">
    <div className="fix-heading"><XCircle size={18} /><div><strong>Fix list - Attempt {receipt.attempt ?? 1} of {receipt.attemptsAllowed ?? 3}</strong>
      <p>{receipt.outcome === 'refunded' ? 'Final attempt failed. Credits were refunded to the buyer.' : `${remaining} attempt(s) remaining after this one.`} Saved to Box Receipts{receipt.fixList?.fileName ? ` as ${receipt.fixList.fileName}` : ''}.</p></div></div>
    <div className="table-wrap">
      <table className="issue-table">
        <thead><tr><th>Row</th><th>Column</th><th>Problem</th><th>Rule</th></tr></thead>
        <tbody>{receipt.report.issues.map((issue, index) => <tr key={index}>
          <td>{issue.row ?? '-'}</td><td>{issue.column ?? '-'}</td><td>{issue.message}</td><td>{issue.rule}</td>
        </tr>)}</tbody>
      </table>
    </div>
  </div>;
}

function DeliveryPanel({ deal, mode, busy, onDeliver }) {
  const [sample, setSample] = useState('passing');
  const phase = deal.watch?.state ?? 'watching';
  const phaseLabel = phase === 'checking' ? 'Checking delivery' : phase === 'retrying' ? 'Retrying' : phase === 'waiting' ? 'Waiting for a valid file' : phase === 'needs_fix' ? 'Fix needed - watching for resubmission' : 'Watching Inbox';
  const attempts = deal.attempts?.length ?? 0;
  const rules = deal.rules ?? {};
  const chips = [];
  if (rules.minContacts > 0) chips.push(`Minimum contacts: ${rules.minContacts}`);
  if (rules.requiredColumns?.length) chips.push(`Required: ${rules.requiredColumns.join(', ')}`);
  if (rules.emailFormat) chips.push('Email format');
  if (rules.uniqueEmails) chips.push('Unique emails');
  if (rules.allowedDomains?.length) chips.push(`Allowed domains: ${rules.allowedDomains.join(', ')}`);
  if (rules.blockedDomains?.length) chips.push(`Blocked domains: ${rules.blockedDomains.join(', ')}`);
  return <section className="panel">
    <div className="panel-heading"><span className="section-icon"><FolderOpen size={19} /></span><div><div className="eyebrow">Step 03</div><h2>Deliver and fix</h2></div></div>
    <p className="panel-intro"><strong>{deal.title}</strong> has {number(deal.amount)} credits locked. Attempts used: {attempts} of 3. A failed attempt gets a fix list; the third failure refunds the buyer.</p>
    <div className="criteria-summary">{chips.map(chip => <span key={chip}>{chip}</span>)}</div>
    <div className="watch-note"><strong>{phaseLabel}</strong>
      <p>{deal.watch?.message ?? (mode === 'box' ? 'Upload the deal CSV to the Box Inbox. The agent reads only from Inbox.' : 'Send a demo CSV below to simulate a Box Inbox delivery.')}</p>
      <code>{`${deal.id}.csv`}</code></div>
    <AttemptMeter deal={deal} />
    {deal.receipt?.outcome === 'needs_fix' && <FixList receipt={deal.receipt} />}
    {mode === 'demo' && <div className="delivery-form">
      <label>Simulate an Inbox delivery
        <select value={sample} onChange={event => setSample(event.target.value)}>
          <option value="passing">Passing CSV - valid unique contacts</option>
          <option value="failing">Failing CSV - duplicate and invalid email</option>
          <option value="failingMissing">Failing CSV - missing field</option>
          <option value="failingDomain">Failing CSV - blocked domain</option>
          <option value="small">Small CSV - 2 contacts (minimum contact check)</option>
        </select>
      </label>
      <div className="form-actions"><DiscoverButton label={busy ? 'Sending...' : 'Send demo CSV'} className="run-button" onClick={() => { if (!busy) onDeliver(deal.id, sample); }} /></div>
    </div>}
  </section>;
}

function ReceiptPanel({ deal, mode }) {
  const receipt = deal.receipt;
  if (!receipt) return <section className="panel">
    <div className="panel-heading"><span className="section-icon secondary"><FileText size={19} /></span><div><div className="eyebrow">Step 04</div><h2>Receipt and history</h2></div></div>
    <div className="empty-receipt"><div className="receipt-art" aria-hidden="true"><FileText size={29} strokeWidth={1.5} /><span><Check size={13} /></span></div><h3>No receipt yet</h3><p>Deliver a CSV and the verdict, file hash, and chained receipt will appear here.</p></div>
  </section>;
  return <section className="panel">
    <div className="panel-heading"><span className="section-icon secondary"><FileText size={19} /></span><div><div className="eyebrow">Step 04</div><h2>Receipt and chain</h2></div></div>
    <p className="panel-intro">Every checked delivery gets a SHA-256 file hash and a receipt hash chained to the previous receipt.</p>
    <div className="receipt-detail">
      <div className="receipt-title"><strong>{deal.title}</strong><Status status={deal.status} /></div>
      <div className="receipt-checks">{receipt.report?.checks?.map(check => <div key={check.name}>{check.passed ? <CheckCircle2 size={16} /> : <XCircle size={16} />} <span>{check.name}</span><small>{check.passed ? 'Pass' : 'Fail'}</small></div>)}</div>
      <div className="hash-grid">
        <div><span>Outcome</span><strong>{receipt.outcome === 'needs_fix' ? 'Needs fix' : receipt.outcome === 'released' ? 'Released' : receipt.outcome === 'refunded' ? 'Refunded' : receipt.outcome}</strong></div>
        <div><span>Attempt</span><strong>{receipt.attempt ?? '1'} of {receipt.attemptsAllowed ?? '1'}</strong></div>
        <div><span>Delivery file</span><strong>{receipt.file?.name ?? 'Legacy receipt'}</strong></div>
        <div><span>Chain position</span><strong>{receipt.sequence != null ? `#${receipt.sequence}` : 'Not chained (legacy)'}</strong></div>
        <div className="wide"><span>File SHA-256</span><code>{receipt.file?.sha256 ?? 'Not recorded in legacy receipt'}</code></div>
        <div className="wide"><span>Previous receipt hash</span><code>{receipt.prevHash ?? (receipt.sequence != null ? 'Genesis' : 'Not chained (legacy)')}</code></div>
        <div className="wide"><span>Receipt hash</span><code>{receipt.receiptHash ?? 'Not recorded in legacy receipt'}</code></div>
      </div>
      {receipt.report?.issues?.length > 0 && deal.status !== 'locked' && <FixList receipt={receipt} />}
      <p className="receipt-location">Saved to {mode === 'box' ? `Box Receipts${deal.receiptFile ? ` - ${deal.receiptFile}` : ` - ${deal.receiptLocation?.replace('receipt:', '')}`}` : 'local demo receipts'}</p>
      <a className="download" href={`/api/deals/${deal.id}/receipt`} download>Download latest receipt <ArrowUpRight size={14} /></a>
      {deal.attempts?.length > 0 && <div className="attempt-history">
        <div className="subheading"><ClipboardCheck size={17} /> Attempt history</div>
        {deal.attempts.map(item => <div className="attempt-row" key={item.attempt}>
          <span>Attempt {item.attempt}</span>
          <strong>{item.outcome === 'released' ? 'Released' : item.outcome === 'refunded' ? 'Refunded' : 'Needs fix'}</strong>
          <code>{String(item.fileHash ?? '').slice(0, 12)}...</code>
          <small>{item.receiptFile ?? ''}</small>
        </div>)}
      </div>}
    </div>
  </section>;
}

function TamperPanel({ items }) {
  return <section className="panel">
    <div className="panel-heading"><span className="section-icon secondary"><LockKeyhole size={19} /></span><div><div className="eyebrow">Simulation on sample data</div><h2>Tamper checks</h2></div></div>
    <p className="panel-intro">Simulation on sample data only. These isolated runs use the built-in sample CSVs and an in-memory ledger; they do not touch real Box files or balances, and none of them get paid.</p>
    {!items && <p className="muted">Running tamper checks...</p>}
    <div className="tamper-list">{items?.map(item => <div className="tamper-card" key={item.id}>
      <div className="tamper-head"><span className={`not-paid ${item.blocked ? '' : 'failed'}`}>{item.paid ? 'Paid' : 'Not paid'}</span><strong>{item.title}</strong></div>
      <p>{item.detail}</p>
    </div>)}</div>
  </section>;
}

function HistoryPanel({ deals, selectedId, onSelect }) {
  return <section className="panel">
    <div className="panel-heading"><span className="section-icon secondary"><FileCheck2 size={19} /></span><div><div className="eyebrow">Activity</div><h2>Deal history</h2></div></div>
    {!deals.length && <p className="panel-intro">No deals yet. Teach rules from examples to start one.</p>}
    <div className="history">{deals.map(deal => <button key={deal.id} className={`history-row ${selectedId === deal.id ? 'selected' : ''}`} onClick={() => onSelect(deal.id)}>
      <span className="history-icon">{deal.status === 'released' ? <ArrowUpRight size={16} /> : deal.status === 'refunded' ? <ArrowDownLeft size={16} /> : <LockKeyhole size={16} />}</span>
      <span className="history-name">{deal.title}<small>{number(deal.amount)} credits - attempts {deal.attempts?.length ?? 0}/3</small></span>
      <Status status={deal.status} />
    </button>)}</div>
  </section>;
}

function App() {
  const [state, setState] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [selectedId, setSelectedId] = useState(null);
  const [tamper, setTamper] = useState(null);
  const [title, setTitle] = useState('Contact list delivery');
  const [amount, setAmount] = useState('120');
  const [minContacts, setMinContacts] = useState('3');
  const [sampleCsv, setSampleCsv] = useState(defaultSampleCsv);
  const [headers, setHeaders] = useState([]);
  const [rows, setRows] = useState([]);
  const [labels, setLabels] = useState(defaultLabels);
  const [preview, setPreview] = useState(null);

  async function refresh() { setState(await api('/api/state')); }

  async function parseRows(csv, preserve = false) {
    const data = await api('/api/rules/parse', { sampleCsv: csv });
    setHeaders(data.headers);
    setRows(data.rows);
    setLabels(old => {
      if (preserve) return data.rows.map((_, index) => old[index] ?? 'good');
      return data.rows.map((_, index) => old[index] ?? 'good');
    });
    setPreview(null);
  }

  useEffect(() => {
    refresh().catch(err => setError(err.message));
    parseRows(defaultSampleCsv, true).catch(err => setError(err.message));
    api('/api/tamper-demo').then(setTamper).catch(() => {});
    const timer = setInterval(() => { refresh().catch(() => {}); }, 2500);
    return () => clearInterval(timer);
  }, []);

  async function run(fn) {
    setBusy(true); setError('');
    try { await fn(); await refresh(); } catch (err) { setError(err.message); } finally { setBusy(false); }
  }

  const loadRows = csv => { api('/api/rules/parse', { sampleCsv: csv }).then(data => {
    setHeaders(data.headers); setRows(data.rows);
    setLabels(old => data.rows.map((_, index) => old[index] ?? 'good'));
    setPreview(null); setError('');
  }).catch(err => setError(err.message)); };

  const infer = () => run(async () => {
    const result = await api('/api/rules/infer', { sampleCsv, labels, minContacts: Number(minContacts) });
    setPreview(result);
  });

  const create = () => run(async () => {
    const deal = await api('/api/deals', { title, amount: Number(amount), minContacts: Number(minContacts), sampleCsv, labels });
    setSelectedId(deal.id);
    setPreview({ rules: deal.rules, explanations: deal.explanations, unexplainedBadRows: deal.unexplainedBadRows });
  });

  const approve = (id, role) => run(async () => { await api(`/api/deals/${id}/approve`, { role }); setSelectedId(id); });
  const deliver = (id, sample) => run(async () => { await api('/api/demo/deliver', { dealId: id, sample }); setSelectedId(id); });
  const reset = () => { if (window.confirm('Reset all local demo balances and deals?')) run(async () => { await api('/api/reset', {}); setSelectedId(null); setPreview(null); setSampleCsv(defaultSampleCsv); setMinContacts('3'); const parsed = await api('/api/rules/parse', { sampleCsv: defaultSampleCsv }); setHeaders(parsed.headers); setRows(parsed.rows); setLabels(defaultLabels); }); };

  const selected = state?.deals.find(deal => deal.id === selectedId) ?? state?.deals[0] ?? null;

  return <><header className="topbar"><div className="top-inner"><Brand /><div className="top-meta"><span className="event-label">Hack-mas 2026</span><span className="top-divider" /><span className="mode"><i />{state?.mode === 'box' ? 'Box connected' : 'Local demo'}</span></div></div></header>
    <main className="workspace">
      <div className="page-heading"><div><div className="eyebrow page-kicker"><span /> Paid work referee</div><h1>Teach the rules, then pay</h1><p>Turn "do it well" into plain rules both sides approve. Credits pay only after a CSV meets them.</p></div>
        <div className="heading-actions">{state?.mode === 'demo' && <button className="reset" disabled={busy} onClick={reset}><RotateCcw size={15} /> Reset demo</button>}</div>
      </div>
      {error && <div className="error" role="alert">{error}</div>}
      {state ? <>
        <Balance state={state} />
        <div className="content-grid">
          <div className="main-stack">
            <TeachPanel state={state} busy={busy} title={title} setTitle={setTitle} amount={amount} setAmount={setAmount}
              minContacts={minContacts} setMinContacts={setMinContacts}
              sampleCsv={sampleCsv} setSampleCsv={setSampleCsv} headers={headers} rows={rows} labels={labels} setLabels={setLabels}
              preview={preview} setPreview={setPreview} onLoadRows={loadRows} onInfer={infer} onCreate={create} />
            {selected?.status === 'draft' && <ApprovalPanel key={`approve-${selected.id}`} deal={selected} busy={busy} onApprove={approve} />}
            {selected?.status === 'locked' && <DeliveryPanel key={`deliver-${selected.id}`} deal={selected} mode={state.mode} busy={busy} onDeliver={deliver} />}
            {selected && selected.status !== 'draft' && selected.receipt && <ReceiptPanel key={`receipt-${selected.id}`} deal={selected} mode={state.mode} />}
          </div>
          <aside className="side-stack">
            <TamperPanel items={tamper} />
            <HistoryPanel deals={state.deals} selectedId={selected?.id ?? null} onSelect={setSelectedId} />
          </aside>
        </div>
      </> : <p>Loading workspace...</p>}
      <footer>Show, Then Pay <span>-</span> Pretend-credit escrow referee</footer>
    </main></>;
}

createRoot(document.getElementById('root')).render(<App />);
