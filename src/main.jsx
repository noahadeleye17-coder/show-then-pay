import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Check, CheckCircle2, Copy, Layers3, RotateCcw, XCircle } from 'lucide-react';
import { DiscoverButton } from './components/discover-button.tsx';
import '@fontsource-variable/schibsted-grotesk/index.css';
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
const demoOptions = [
  { key: 'passing', label: 'Passing file' },
  { key: 'failing', label: 'Duplicate and invalid email' },
  { key: 'failingMissing', label: 'Missing field' },
  { key: 'failingDomain', label: 'Blocked domain' },
  { key: 'small', label: 'Fewer than minimum rows' },
];

async function api(path, body) {
  const response = await fetch(path, body === undefined ? undefined : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Request failed.');
  return data;
}

function Brand() {
  return <div className="brand"><span className="brand-mark" aria-hidden="true"><Layers3 size={21} strokeWidth={2.1} /></span><span>Show, Then Pay</span></div>;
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
        <span className="rule-number" aria-hidden="true">{index + 1}</span>
        <div>
          <strong>{item.title}</strong>
          <p>{item.detail}</p>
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

function MoneyTrack({ deal, state, proposedAmount }) {
  const holder = !deal || deal.status === 'draft' || deal.status === 'refunded' ? 'buyer' : deal.status === 'locked' ? 'locked' : 'worker';
  const stop = holder === 'buyer' ? 0 : holder === 'locked' ? 1 : 2;
  const holderLabel = holder === 'buyer' ? 'Buyer' : holder === 'locked' ? 'Locked' : 'Worker';
  const dealAmount = deal ? deal.amount : Math.max(0, Number(proposedAmount) || 0);
  const lockedTotal = state.deals.filter(item => item.status === 'locked').reduce((sum, item) => sum + item.amount, 0);
  const title = deal ? deal.title : 'New deal';
  const stations = [
    { key: 'buyer', label: 'Buyer', value: state.buyer, caption: 'Total buyer balance' },
    { key: 'locked', label: 'Locked', value: lockedTotal, caption: 'Total locked across all deals' },
    { key: 'worker', label: 'Worker', value: state.worker, caption: 'Total worker balance' },
  ];
  return <section className="money-track" data-holder={holder} aria-label={`Money track for ${title}`}>
    <p className="sr-only" aria-live="polite">{`This deal amount ${number(dealAmount)} credits sits with ${holderLabel}. Totals across all deals: buyer ${number(state.buyer)}, locked ${number(lockedTotal)}, worker ${number(state.worker)}.`}</p>
    <div className="money-track-head">
      <div className="money-track-title">{title}</div>
      <div className="money-track-amount">This deal amount <strong>{number(dealAmount)} CR</strong></div>
    </div>
    <div className="money-track-grid">
      <div className="money-track-line" aria-hidden="true" />
      <div className="money-mover" key={deal?.id ?? 'new'} style={{ '--stop': stop }} aria-hidden="true">
        <span className="money-light" />
        <span className="money-token"><span className="token-label">This deal </span>{number(dealAmount)} CR</span>
      </div>
      {stations.map(station => <div className={`money-station ${holder === station.key ? 'active' : ''}`} key={station.key}>
        <span className="station-label">{station.label}</span>
        <strong className="station-value">{number(station.value)}<span>CR</span></strong>
        <span className="station-caption">{station.caption}</span>
      </div>)}
    </div>
  </section>;
}

function DealRail({ deals, selectedId, onSelect, onNew }) {
  return <aside className="deal-rail" aria-label="Deals">
    <section className="rail-card deal-card">
      <div className="card-head">
        <h2>Deals</h2>
        <button type="button" className={`new-deal ${selectedId === null ? 'active' : ''}`} onClick={onNew}>New deal</button>
      </div>
      {!deals.length && <p className="muted">No deals yet.</p>}
      <div className="deal-list">
        {deals.map(deal => <button type="button" key={deal.id} className={`deal-row ${selectedId === deal.id ? 'selected' : ''}`} onClick={() => onSelect(deal.id)} aria-current={selectedId === deal.id ? 'true' : undefined}>
          <span className="deal-title">{deal.title}</span>
          <span className="deal-meta">{number(deal.amount)} CR, {deal.attempts?.length ?? 0} of 3 attempts</span>
          <Status status={deal.status} />
        </button>)}
      </div>
    </section>
  </aside>;
}

function RulesPanel({ preview, deal }) {
  const source = preview ?? (deal ? { rules: deal.rules, explanations: deal.explanations, unexplainedBadRows: deal.unexplainedBadRows } : null);
  const note = deal ? `For ${deal.title}` : preview ? 'Draft rules from this sample' : 'No rules yet';
  return <aside className="rules-column" aria-label="Rules">
    <section className="rail-card rules-card">
      <div className="card-head"><h2>Rules</h2><span className="card-note">{note}</span></div>
      {source ? <RuleList rules={source.rules} explanations={source.explanations} unexplainedBadRows={source.unexplainedBadRows} /> : <p className="muted">Infer rules from the sample to see the agreed rules here.</p>}
    </section>
  </aside>;
}

function TeachPanel({
  state, busy, title, setTitle, amount, setAmount, minContacts, setMinContacts, sampleCsv, setSampleCsv, headers, rows, labels, setLabels,
  preview, onLoadRows, onInfer, onCreate,
}) {
  function mark(index, label) {
    setLabels(old => old.map((value, position) => position === index ? label : value));
  }
  return <section className="step-panel current-step" aria-labelledby="teach-title">
    <div className="step-head"><span className="step-index">Step 1</span><h2 id="teach-title">Teach the rules</h2></div>
    <p className="step-intro">Paste sample rows and mark each one good or bad. Your labels turn into fixed rules.</p>
    <div className="field-grid">
      <label>Deal name<input value={title} onChange={event => setTitle(event.target.value)} maxLength={100} /></label>
      <label>Credits to lock<input type="number" min="1" max={state.buyer} value={amount} onChange={event => setAmount(event.target.value)} /></label>
      <label>Minimum rows<input type="number" min="1" max="100000" value={minContacts} onChange={event => setMinContacts(event.target.value)} /></label>
    </div>
    <label className="sample-field">Sample CSV
      <textarea value={sampleCsv} onChange={event => setSampleCsv(event.target.value)} rows={8} spellCheck="false" />
    </label>
    <div className="inline-actions">
      <button className="secondary" type="button" disabled={busy} onClick={() => onLoadRows(sampleCsv)}>Load rows</button>
      <span className="action-note">Mark each row Good or Bad below.</span>
    </div>
    {rows.length > 0 ? <div className="table-wrap">
      <table className="sample-table">
        <thead><tr><th scope="col">Row</th>{headers.map(header => <th scope="col" key={header}>{header}</th>)}<th scope="col">Label</th></tr></thead>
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
      {!preview && <span className="action-note">Infer rules to see them in the rules column.</span>}
    </div>
  </section>;
}

function ApprovalPanel({ deal, busy, onApprove }) {
  const buyer = Boolean(deal.approvals?.buyer);
  const worker = Boolean(deal.approvals?.worker);
  return <section className="step-panel current-step" aria-labelledby="approve-title">
    <div className="step-head"><span className="step-index">Step 2</span><h2 id="approve-title">Approve the rules</h2></div>
    <p className="step-intro"><strong>{deal.title}</strong> is waiting for both sides. {number(deal.amount)} credits lock only after buyer and worker approve the rules on the right.</p>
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

function fixInstruction(issue, rules = {}) {
  switch (issue.rule) {
    case 'Minimum contacts': {
      const missing = Math.max(0, Number(rules.minContacts ?? 0) - Number(issue.value ?? 0));
      return missing > 0 ? `Add ${missing} more row${missing === 1 ? '' : 's'}, then resubmit.` : 'Add more rows, then resubmit.';
    }
    case 'Required fields':
      return issue.row == null ? `Add the "${issue.column}" column to the header.` : `Fill in "${issue.column}" on row ${issue.row}.`;
    case 'Email format':
      return `Replace "${issue.value}" with a valid email address.`;
    case 'Unique emails':
      return 'Use an email that has not already appeared in the file.';
    case 'Allowed domains':
      return `Use an allowed domain${rules.allowedDomains?.length ? `: ${rules.allowedDomains.join(', ')}` : ''}.`;
    case 'Blocked domains':
      return 'Use an email domain that is not blocked.';
    case 'Reused delivery':
      return 'Submit new rows that are not a normalized copy of an earlier delivery.';
    case 'CSV structure':
      return 'Fix the CSV so it has one valid header row and matching columns on every row.';
    default:
      return 'Fix this row and resubmit the file.';
  }
}

function FixList({ receipt, rules, mode, pulse = false }) {
  if (!receipt?.report?.issues?.length) return null;
  const remaining = receipt.attemptsRemaining ?? Math.max(0, 3 - (receipt.attempt ?? 3));
  return <div className={`fix-list ${pulse ? 'coral-pulse' : ''}`}>
    <div className="fix-heading"><XCircle size={20} aria-hidden="true" /><div><strong>Fix list for attempt {receipt.attempt ?? 1} of {receipt.attemptsAllowed ?? 3}</strong>
      <p>{receipt.outcome === 'refunded' ? 'Final attempt failed. Credits were refunded to the buyer.' : `${remaining} attempt(s) remaining after this one. Saved to ${mode === 'box' ? 'Box Receipts' : 'local demo receipts'}${receipt.fixList?.fileName ? ` as ${receipt.fixList.fileName}` : ''}.`}</p></div></div>
    <div className="issue-list">
      {receipt.report.issues.map((issue, index) => <article className="issue-card" key={`${issue.rule}-${issue.row ?? 'file'}-${issue.column ?? 'all'}-${index}`}>
        <div className="issue-meta">
          <span className="issue-location">{issue.row == null ? 'Whole file' : `Row ${issue.row}`}</span>
          {issue.column && <span>Column: {issue.column}</span>}
          <span className="issue-rule">{issue.rule}</span>
        </div>
        {issue.value !== '' && issue.value != null && <p className="issue-value">Value: <code>{issue.value}</code></p>}
        <p className="issue-problem">{issue.message}</p>
        <p className="issue-fix"><strong>How to fix:</strong> {fixInstruction(issue, rules)}</p>
      </article>)}
    </div>
  </div>;
}

function DeliveryPanel({ deal, mode, busy, onDeliver }) {
  const [sample, setSample] = useState('passing');
  const [copyState, setCopyState] = useState('idle');
  const phase = deal.watch?.state ?? 'watching';
  const phaseLabel = phase === 'checking' ? 'Checking delivery' : phase === 'retrying' ? 'Retrying' : phase === 'waiting' ? 'Waiting for a valid file' : phase === 'needs_fix' ? 'Fix needed, watching for resubmission' : 'Watching Inbox';
  const attempts = deal.attempts?.length ?? 0;
  const filename = `${deal.id}.csv`;
  async function copyFilename() {
    try { await navigator.clipboard.writeText(filename); setCopyState('copied'); }
    catch { setCopyState('failed'); }
  }
  return <section className="step-panel current-step" aria-labelledby="deliver-title">
    <div className="step-head"><span className="step-index">Step 3</span><h2 id="deliver-title">Deliver the file</h2></div>
    <p className="step-intro"><strong>{deal.title}</strong> has {number(deal.amount)} credits locked. Attempts used: {attempts} of 3. A failed attempt gets a fix list; the third failure refunds the buyer.</p>
    <div className="watch-note">
      <div className="watch-head"><span className={`watch-dot ${phase}`} aria-hidden="true" /><strong>{phaseLabel}</strong></div>
      <p>{deal.watch?.message ?? (mode === 'box' ? 'Upload the deal CSV to the Box Inbox. The agent reads only from Inbox.' : 'Send a demo CSV below to simulate a Box Inbox delivery.')}</p>
      {mode === 'box' && <div className="filename-row">
        <code>{filename}</code>
        <button type="button" className="copy-button" onClick={copyFilename}>
          {copyState === 'copied' ? <Check size={15} aria-hidden="true" /> : <Copy size={15} aria-hidden="true" />}
          {copyState === 'copied' ? 'Copied' : copyState === 'failed' ? 'Copy failed' : 'Copy file name'}
        </button>
      </div>}
    </div>
    <AttemptMeter deal={deal} />
    {deal.receipt?.outcome === 'needs_fix' && <FixList key={`fix-${deal.receipt.receiptHash ?? deal.receipt.sequence ?? 'latest'}`} receipt={deal.receipt} rules={deal.rules} mode={mode} pulse />}
    {mode === 'demo' && <div className="demo-delivery">
      <h3>Send a demo file</h3>
      <div className="demo-options" role="group" aria-label="Demo CSV">
        {demoOptions.map(option => <button key={option.key} type="button" className={`demo-option ${sample === option.key ? 'active' : ''}`} aria-pressed={sample === option.key} onClick={() => setSample(option.key)}>{option.label}</button>)}
      </div>
      <div className="form-actions"><DiscoverButton label={busy ? 'Sending...' : 'Send demo CSV'} className="run-button" onClick={() => { if (!busy) onDeliver(deal.id, sample); }} /></div>
    </div>}
  </section>;
}

function ReceiptDetail({ deal, receipt, mode }) {
  const location = mode === 'box'
    ? `Box Receipts${deal.receiptFile ? ` - ${deal.receiptFile}` : deal.receiptLocation ? ` - ${deal.receiptLocation.replace('receipt:', '')}` : ''}`
    : 'local demo receipts';
  return <div className="receipt-detail">
    <div className="receipt-title"><h3>Receipt</h3><Status status={deal.status} /></div>
    <div className="receipt-checks">{receipt.report?.checks?.map(check => <div key={check.name} className={check.passed ? 'check-pass' : 'check-fail'}>{check.passed ? <CheckCircle2 size={16} aria-hidden="true" /> : <XCircle size={16} aria-hidden="true" />} <span>{check.name}</span><small>{check.passed ? 'Pass' : 'Fail'}</small></div>)}</div>
    <div className="hash-grid">
      <div><span>Outcome</span><strong>{receipt.outcome === 'needs_fix' ? 'Needs fix' : receipt.outcome === 'released' ? 'Released' : receipt.outcome === 'refunded' ? 'Refunded' : receipt.outcome}</strong></div>
      <div><span>Attempt</span><strong>{receipt.attempt ?? '1'} of {receipt.attemptsAllowed ?? '1'}</strong></div>
      <div><span>Delivery file</span><strong>{receipt.file?.name ?? 'Legacy receipt'}</strong></div>
      <div><span>Chain position</span><strong>{receipt.sequence != null ? `#${receipt.sequence}` : 'Not chained (legacy)'}</strong></div>
      <div className="wide"><span>File SHA-256</span><code>{receipt.file?.sha256 ?? 'Not recorded in legacy receipt'}</code></div>
      <div className="wide"><span>Previous receipt hash</span><code>{receipt.prevHash ?? (receipt.sequence != null ? 'Genesis' : 'Not chained (legacy)')}</code></div>
      <div className="wide"><span>Receipt hash</span><code>{receipt.receiptHash ?? 'Not recorded in legacy receipt'}</code></div>
    </div>
    <p className="receipt-location">Saved to {location}</p>
    <div className="receipt-actions"><DiscoverButton label="Download receipt" href={`/api/deals/${deal.id}/receipt`} className="run-button compact-button" /></div>
    {deal.attempts?.length > 0 && <div className="attempt-history">
      <h3>Attempt history</h3>
      {deal.attempts.map(item => <div className="attempt-row" key={item.attempt}>
        <span>Attempt {item.attempt}</span>
        <strong>{item.outcome === 'released' ? 'Released' : item.outcome === 'refunded' ? 'Refunded' : 'Needs fix'}</strong>
        <code>{String(item.fileHash ?? '').slice(0, 12)}...</code>
        <small>{item.receiptFile ?? ''}</small>
      </div>)}
    </div>}
  </div>;
}

function ResultPanel({ deal, mode }) {
  const receipt = deal.receipt;
  const paid = deal.status === 'released';
  return <section className={`step-panel current-step result-panel ${paid ? 'result-paid' : 'result-refused'} ${paid ? '' : 'coral-pulse'}`} aria-labelledby="result-title">
    {paid && <div className="result-flare" aria-hidden="true" />}
    <div className="result-hero">
      <span className="result-mark" aria-hidden="true">{paid ? <CheckCircle2 size={36} /> : <XCircle size={36} />}</span>
      <div>
        <h2 id="result-title">{paid ? 'Paid' : 'Not paid'}</h2>
        <p>{paid ? `${number(deal.amount)} credits were released to the worker.` : `${number(deal.amount)} credits were returned to the buyer.`}</p>
      </div>
    </div>
    {!paid && receipt && <FixList receipt={receipt} rules={deal.rules} mode={mode} />}
    {receipt ? <ReceiptDetail deal={deal} receipt={receipt} mode={mode} /> : <p className="muted">No receipt is recorded for this deal.</p>}
  </section>;
}

function SimulationPanel({ items }) {
  return <section className="step-panel simulation-panel" aria-labelledby="simulation-title">
    <div className="step-head"><h2 id="simulation-title">Cheat simulation</h2></div>
    <p className="step-intro">Simulation on sample data only. These isolated runs use the built-in sample CSVs and an in-memory ledger; they do not touch real Box files or balances, and none of them get paid.</p>
    {!items && <p className="muted">Running cheat simulation...</p>}
    <div className="tamper-list">
      {items?.map(item => <article className="tamper-card" key={item.id}>
        <div className="tamper-head"><strong>{item.title}</strong><span className={`outcome-pill ${item.paid ? 'is-paid' : item.blocked ? 'is-blocked' : 'is-failed'}`}>{item.paid ? 'Paid' : 'Not paid'}</span></div>
        <p>{item.detail}</p>
      </article>)}
    </div>
  </section>;
}

function App() {
  const [state, setState] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [activeTab, setActiveTab] = useState('workspace');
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

  async function parseRows(csv) {
    const data = await api('/api/rules/parse', { sampleCsv: csv });
    setHeaders(data.headers);
    setRows(data.rows);
    setLabels(old => data.rows.map((_, index) => old[index] ?? 'good'));
    setPreview(null);
  }

  useEffect(() => {
    refresh().catch(err => setError(err.message));
    parseRows(defaultSampleCsv).catch(err => setError(err.message));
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
  const reset = () => { if (window.confirm('Reset all local demo balances and deals?')) run(async () => { await api('/api/reset', {}); setSelectedId(null); setPreview(null); setSampleCsv(defaultSampleCsv); setMinContacts('3'); setActiveTab('workspace'); const parsed = await api('/api/rules/parse', { sampleCsv: defaultSampleCsv }); setHeaders(parsed.headers); setRows(parsed.rows); setLabels(defaultLabels); }); };
  const selectDeal = id => { setSelectedId(id); setPreview(null); setActiveTab('workspace'); };
  const newDeal = () => { setSelectedId(null); setPreview(null); setActiveTab('workspace'); };

  const selected = selectedId && state ? state.deals.find(deal => deal.id === selectedId) ?? null : null;
  const step = !selected ? 'teach' : selected.status === 'draft' ? 'approve' : selected.status === 'locked' ? 'deliver' : 'result';

  return <div className="app-shell">
    <header className="topbar"><div className="top-inner">
      <Brand />
      <div className="top-meta">
        <span className="mode"><i aria-hidden="true" />{state?.mode === 'box' ? 'Box connected' : 'Local demo'}</span>
        {state?.mode === 'demo' && <button className="reset" type="button" disabled={busy} onClick={reset}><RotateCcw size={15} aria-hidden="true" /> Reset demo</button>}
      </div>
    </div></header>
    <main className="workspace">
      <div className="page-intro">
        <h1>Pay for work only when it passes the rules you both agreed.</h1>
        <p>Agree the rules, deliver the file, get paid or fix it.</p>
      </div>
      <div className="page-tabs" role="tablist" aria-label="Views">
        <button type="button" role="tab" aria-selected={activeTab === 'workspace'} className="page-tab" onClick={() => setActiveTab('workspace')}>Workspace</button>
        <button type="button" role="tab" aria-selected={activeTab === 'simulation'} className="page-tab" onClick={() => setActiveTab('simulation')}>Cheat simulation</button>
      </div>
      {error && <div className="error" role="alert">{error}</div>}
      {state ? <div className="deal-layout">
        <DealRail deals={state.deals} selectedId={selectedId} onSelect={selectDeal} onNew={newDeal} />
        <div className="money-track-wrap"><MoneyTrack deal={selected} state={state} proposedAmount={amount} /></div>
        <div className="main-column" role="tabpanel" aria-label={activeTab === 'workspace' ? 'Workspace' : 'Cheat simulation'}>
          {activeTab === 'workspace' ? <>
            {step === 'teach' && <TeachPanel state={state} busy={busy} title={title} setTitle={setTitle} amount={amount} setAmount={setAmount}
              minContacts={minContacts} setMinContacts={value => { setMinContacts(value); setPreview(null); }}
              sampleCsv={sampleCsv} setSampleCsv={value => { setSampleCsv(value); setPreview(null); }} headers={headers} rows={rows} labels={labels} setLabels={setLabels}
              preview={preview} onLoadRows={loadRows} onInfer={infer} onCreate={create} />}
            {step === 'approve' && <ApprovalPanel key={`approve-${selected.id}`} deal={selected} busy={busy} onApprove={approve} />}
            {step === 'deliver' && <DeliveryPanel key={`deliver-${selected.id}`} deal={selected} mode={state.mode} busy={busy} onDeliver={deliver} />}
            {step === 'result' && <ResultPanel key={`result-${selected.id}-${selected.status}`} deal={selected} mode={state.mode} />}
          </> : <SimulationPanel items={tamper} />}
        </div>
        <RulesPanel preview={preview} deal={selected} />
      </div> : <p className="muted">Loading workspace...</p>}
    </main>
  </div>;
}

createRoot(document.getElementById('root')).render(<App />);
