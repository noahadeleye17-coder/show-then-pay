import React, { useEffect, useRef, useState } from 'react';
import { Check, CheckCircle2, Copy, RotateCcw, ShieldCheck, XCircle } from 'lucide-react';
import { DiscoverButton } from './components/discover-button.tsx';
import { VoiceFill } from './voice/voice-fill.jsx';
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
const statusLabels = { draft: 'Awaiting approval', locked: 'Held', released: 'Released', refunded: 'Refunded' };
const shortTime = value => new Date(value).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const demoOptions = [
  { key: 'failing', label: 'Duplicate and invalid email' },
  { key: 'passing', label: 'Passing file' },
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
  return <div className="brand"><img className="brand-mark" src="/logo.svg" alt="" aria-hidden="true" /><span>Azukari</span></div>;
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
  const holderLabel = holder === 'buyer' ? 'Buyer' : holder === 'locked' ? 'Held in trust' : 'Worker';
  const dealAmount = deal ? deal.amount : Math.max(0, Number(proposedAmount) || 0);
  const lockedTotal = state.deals.filter(item => item.status === 'locked').reduce((sum, item) => sum + item.amount, 0);
  const title = deal ? deal.title : 'New deal';
  const stations = [
    { key: 'buyer', label: 'Buyer', value: state.buyer, caption: 'Total buyer balance' },
    { key: 'locked', label: 'Held in trust', value: lockedTotal, caption: 'Total held across all deals' },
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
        <strong className="station-value">{number(station.value)}<span> CR</span></strong>
        <span className="station-caption">{station.caption}</span>
      </div>)}
    </div>
  </section>;
}

function DealRail({ deals, selectedId, onSelect, onNew }) {
  return <nav className="deal-rail" aria-label="Deals">
    <div className="card-head">
      <h2>Deals</h2>
      <button type="button" className={`new-deal ${selectedId === null ? 'active' : ''}`} onClick={onNew}>New deal</button>
    </div>
    {!deals.length && <p className="muted">No deals yet. Teach the rules to make your first one.</p>}
    <div className="deal-list">
      {deals.map(deal => <button type="button" key={deal.id} className={`deal-row ${selectedId === deal.id ? 'selected' : ''}`} onClick={() => onSelect(deal.id)} aria-current={selectedId === deal.id ? 'true' : undefined}>
        <span className="deal-title">{deal.title}</span>
        <span className="deal-meta">{number(deal.amount)} CR · {deal.attempts?.length ?? 0} of 3 tries</span>
        <Status status={deal.status} />
      </button>)}
    </div>
  </nav>;
}

const stepNames = ['Teach the rules', 'Approve', 'Deliver', 'Settle'];

function Stepper({ step, deal }) {
  const current = { teach: 0, approve: 1, deliver: 2, result: 3 }[step];
  const settledName = deal?.status === 'released' ? 'Paid' : deal?.status === 'refunded' ? 'Refunded' : stepNames[3];
  return <ol className="stepper" aria-label="Deal progress">
    {stepNames.map((name, index) => {
      const done = index < current || (index === 3 && current === 3);
      const state = done ? 'done' : index === current ? 'now' : 'later';
      return <li key={name} className={`stepper-item ${state} ${index === 3 && deal?.status === 'refunded' ? 'refunded' : ''}`} aria-current={index === current ? 'step' : undefined}>
        <span className="stepper-mark" aria-hidden="true">{done ? <Check size={14} strokeWidth={2.6} /> : index + 1}</span>
        <span className="stepper-name">{index === 3 ? settledName : name}</span>
      </li>;
    })}
  </ol>;
}

function RulesPanel({ preview, deal }) {
  const source = preview ?? (deal ? { rules: deal.rules, explanations: deal.explanations, unexplainedBadRows: deal.unexplainedBadRows } : null);
  const note = deal ? `For ${deal.title}` : preview ? 'Draft rules from this sample' : 'No rules yet';
  return <aside className="rules-column" aria-label="Rules">
    <section className="rules-card">
      <div className="card-head"><h2>Rules</h2><span className="card-note">{note}</span></div>
      {source ? <RuleList rules={source.rules} explanations={source.explanations} unexplainedBadRows={source.unexplainedBadRows} /> : <p className="muted">Infer rules from the sample to see the agreed rules here.</p>}
    </section>
  </aside>;
}

function TeachPanel({
  state, busy, title, setTitle, amount, setAmount, minContacts, setMinContacts, sampleCsv, setSampleCsv, headers, rows, labels, setLabels,
  preview, onLoadRows, onInfer, onCreate, voiceResult, onVoiceFill,
}) {
  const working = Boolean(busy);
  function mark(index, label) {
    setLabels(old => old.map((value, position) => position === index ? label : value));
  }
  return <section className="step-panel" aria-labelledby="teach-title">
    <div className="step-head"><h2 id="teach-title">Teach the rules</h2></div>
    <p className="step-intro">Paste sample rows and mark each one good or bad. Your labels turn into fixed rules.</p>
    <VoiceFill enabled={Boolean(state.voiceFill)} fillsLeft={state.fillsLeft} busy={busy} result={voiceResult} onFill={onVoiceFill} />
    <div className="field-grid">
      <label>Deal name<input value={title} onChange={event => setTitle(event.target.value)} maxLength={100} /></label>
      <label>Credits to lock<input type="number" min="1" max={state.buyer} value={amount} onChange={event => setAmount(event.target.value)} /></label>
      <label>Minimum rows<input type="number" min="1" max="100000" value={minContacts} onChange={event => setMinContacts(event.target.value)} /></label>
    </div>
    <label className="sample-field">Sample CSV
      <textarea value={sampleCsv} onChange={event => setSampleCsv(event.target.value)} rows={8} spellCheck="false" />
    </label>
    <div className="inline-actions">
      <button className="secondary" type="button" disabled={working} onClick={() => onLoadRows(sampleCsv)}>Load rows</button>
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
      <button className="secondary" type="button" disabled={working || !rows.length} onClick={onInfer}>{busy === 'infer' ? 'Inferring...' : 'Infer rules'}</button>
      {preview && <DiscoverButton label={busy === 'create' ? 'Saving...' : 'Send rules for approval'} className="run-button" onClick={() => { if (!working) onCreate(); }} />}
      {!preview && <span className="action-note">Infer rules to see them in the rules column.</span>}
    </div>
  </section>;
}

function ApprovalPanel({ deal, busy, onApprove }) {
  const roles = [
    { key: 'buyer', label: 'Buyer', done: Boolean(deal.approvals?.buyer), at: deal.approvalsAt?.buyer },
    { key: 'worker', label: 'Worker', done: Boolean(deal.approvals?.worker), at: deal.approvalsAt?.worker },
  ];
  return <section className="step-panel" aria-labelledby="approve-title">
    <div className="step-head"><h2 id="approve-title">Approve the rules</h2></div>
    <p className="step-intro"><strong>{deal.title}</strong> is waiting for both sides. {number(deal.amount)} credits are held in trust only after the buyer and the worker approve the rules.</p>
    <div className="approval-grid">
      {roles.map(role => <div className={`approval-card ${role.done ? 'approved' : ''}`} key={role.key}>
        <div className="approval-role">{role.label}</div>
        {role.done ? <>
          <strong className="approved-line"><CheckCircle2 size={17} aria-hidden="true" /> Approved</strong>
          <small>{role.at ? shortTime(role.at) : 'Recorded'}</small>
        </> : <>
          <strong>Waiting for approval</strong>
          <DiscoverButton label={busy === `approve-${role.key}` ? 'Approving...' : `Approve as ${role.key}`} className="run-button compact-button" onClick={() => { if (!busy) onApprove(deal.id, role.key); }} />
        </>}
      </div>)}
    </div>
    <p className="action-note">No credits are held until both approvals are recorded. There is no login in this demo: the buttons simply record the buyer and worker roles.</p>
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
      <p>{receipt.outcome === 'refunded' ? 'Final attempt failed. Credits were refunded to the buyer.' : `${remaining} ${remaining === 1 ? 'attempt' : 'attempts'} left. Saved to ${mode === 'box' ? 'Box Receipts' : 'local demo receipts'}${receipt.fixList?.fileName ? ` as ${receipt.fixList.fileName}` : ''}.`}</p></div></div>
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

function DeliveryPanel({ deal, mode, sendsLeft, boxWaking, busy, onDeliver }) {
  const [sample, setSample] = useState(deal.attempts?.length ? 'passing' : 'failing');
  const [copyState, setCopyState] = useState('idle');
  const phase = deal.checking ? 'checking' : deal.watch?.state ?? 'watching';
  const working = busy || deal.checking;
  const phaseLabel = deal.queued ? (boxWaking ? 'Waking up Box' : 'Sending to Box') : phase === 'checking' ? 'Checking delivery' : phase === 'retrying' ? 'Retrying' : phase === 'waiting' ? 'Waiting for a valid file' : phase === 'needs_fix' ? 'Fix needed, watching for resubmission' : 'Watching Inbox';
  const attempts = deal.attempts?.length ?? 0;
  const filename = `${deal.id}.csv`;
  async function copyFilename() {
    try { await navigator.clipboard.writeText(filename); setCopyState('copied'); }
    catch { setCopyState('failed'); }
  }
  return <section className="step-panel" aria-labelledby="deliver-title">
    <div className="step-head"><h2 id="deliver-title">Deliver the file</h2></div>
    <p className="step-intro"><strong>{deal.title}</strong> has {number(deal.amount)} credits held in trust. Attempts used: {attempts} of 3. A failed attempt gets a fix list; the third failure refunds the buyer.</p>
    <div className="watch-note">
      <div className="watch-head"><span className={`watch-dot ${phase}`} aria-hidden="true" /><strong>{phaseLabel}</strong></div>
      <p>{deal.queued ? (boxWaking ? 'The Box connection was asleep and is waking up. Your file is queued and goes in by itself, usually within a minute or so.' : 'Putting your file in the Box Inbox.')
        : deal.checking ? (mode === 'box' ? 'Your file is in the Box Inbox. The agent is reading it back and checking every row.' : 'The agent is checking every row.')
        : deal.watch?.message ?? (mode === 'box' ? 'Send a sample below. The agent puts it in a real Box folder, reads it back, checks it and saves the receipt to Box.' : 'Send a sample file below to simulate a Box Inbox delivery.')}</p>
    </div>
    <AttemptMeter deal={deal} />
    {deal.receipt?.outcome === 'needs_fix' && <FixList key={`fix-${deal.receipt.receiptHash ?? deal.receipt.sequence ?? 'latest'}`} receipt={deal.receipt} rules={deal.rules} mode={mode} pulse />}
    <div className="demo-delivery">
      <h3>Send a sample file</h3>
      <p className="action-note">Each file is made fresh for this deal's rules. Try a bad one first, then a passing one.</p>
      <div className="demo-options" role="group" aria-label="Sample file">
        {demoOptions.map(option => <button key={option.key} type="button" className={`demo-option ${sample === option.key ? 'active' : ''}`} aria-pressed={sample === option.key} onClick={() => setSample(option.key)}>{option.label}</button>)}
      </div>
      <div className="form-actions"><DiscoverButton label={deal.checking ? 'Checking...' : busy === 'deliver' ? 'Sending...' : mode === 'box' ? 'Send through Box' : 'Send sample file'} className="run-button" onClick={() => { if (!working) onDeliver(deal.id, sample); }} />
        {mode === 'box' && sendsLeft != null && <span className="action-note">{sendsLeft} Box {sendsLeft === 1 ? 'delivery' : 'deliveries'} left today</span>}</div>
    </div>
    {mode === 'box' && <details className="own-file"><summary>Running your own copy?</summary>
      <p>You can also upload a CSV with this name to your Box Inbox. To resubmit, upload a new version of it.</p>
      <div className="filename-row"><code>{filename}</code>
        <button type="button" className="copy-button" onClick={copyFilename}>
          {copyState === 'copied' ? <Check size={15} aria-hidden="true" /> : <Copy size={15} aria-hidden="true" />}
          {copyState === 'copied' ? 'Copied' : copyState === 'failed' ? 'Copy failed' : 'Copy file name'}
        </button></div>
    </details>}
  </section>;
}

function ReceiptDetail({ deal, receipt, mode }) {
  const location = mode === 'box'
    ? `Box Receipts${deal.receiptFile ? ` - ${deal.receiptFile}` : deal.receiptLocation ? ` - ${deal.receiptLocation.replace('receipt:', '')}` : ''}`
    : 'local demo receipts';
  const outcome = receipt.outcome === 'needs_fix' ? 'Needs fix' : receipt.outcome === 'released' ? 'Released' : receipt.outcome === 'refunded' ? 'Refunded' : receipt.outcome;
  const rows = [
    ['Attempt', `${receipt.attempt ?? '1'} of ${receipt.attemptsAllowed ?? '1'}`],
    ['Delivery file', receipt.file?.name ?? 'Legacy receipt'],
    ['Chain position', receipt.sequence != null ? `#${receipt.sequence}` : 'Not chained (legacy)'],
    ...(mode === 'box' && deal.attempts?.length > 0 ? [['Box Inbox file ID', deal.attempts.at(-1).fileId], ['Box receipt file ID', deal.attempts.at(-1).receiptId]] : []),
  ];
  const hashes = [
    ['File SHA-256', receipt.file?.sha256 ?? 'Not recorded in legacy receipt'],
    ['Previous receipt hash', receipt.prevHash ?? (receipt.sequence != null ? 'Genesis' : 'Not chained (legacy)')],
    ['Receipt hash', receipt.receiptHash ?? 'Not recorded in legacy receipt'],
  ];
  const stamp = deal.status === 'released' ? 'paid' : deal.status === 'refunded' ? 'refunded' : null;
  return <div className="receipt-detail">
    <article className={`receipt-slip ${stamp ? 'has-stamp' : ''}`} aria-labelledby="receipt-title">
      {stamp && <div className={`receipt-stamp ${stamp}`} aria-hidden="true"><strong>{stamp === 'paid' ? 'PAID' : 'REFUNDED'}</strong><span lang="ja">{stamp === 'paid' ? '預かり済' : '返金済'}</span></div>}
      <div className="receipt-title"><h3 id="receipt-title">Receipt</h3><Status status={deal.status} /></div>
      <div className="receipt-checks">{receipt.report?.checks?.map(check => <div key={check.name} className={check.passed ? 'check-pass' : 'check-fail'}>{check.passed ? <CheckCircle2 size={15} aria-hidden="true" /> : <XCircle size={15} aria-hidden="true" />} <span>{check.name}</span><small>{check.passed ? 'pass' : 'fail'}</small></div>)}</div>
      <div className="receipt-total"><span>{outcome}</span><strong>{number(deal.amount)} CR</strong></div>
      <dl className="receipt-rows">{rows.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
      <dl className="receipt-hashes">{hashes.map(([label, value]) => <div key={label}><dt>{label}</dt><dd><code>{value}</code></dd></div>)}</dl>
      <p className="receipt-location">Saved to {location}</p>
    </article>
    <div className="receipt-actions"><DiscoverButton label="Download receipt" href={`/api/deals/${deal.id}/receipt`} className="run-button compact-button" /></div>
    {deal.attempts?.length > 0 && <div className="attempt-history">
      <h3>Attempt history</h3>
      {deal.attempts.map(item => <div className="attempt-row" key={item.attempt}>
        <span>Attempt {item.attempt}</span>
        <strong className={item.outcome === 'released' ? 'is-paid' : 'is-failed'}>{item.outcome === 'released' ? 'Released' : item.outcome === 'refunded' ? 'Refunded' : 'Needs fix'}</strong>
        <code>{String(item.fileHash ?? '').slice(0, 12)}...</code>
        <small>{item.receiptFile ?? ''}</small>
      </div>)}
    </div>}
  </div>;
}

function ResultPanel({ deal, mode }) {
  const receipt = deal.receipt;
  const paid = deal.status === 'released';
  return <section className={`step-panel result-panel ${paid ? 'result-paid' : 'result-refused'} ${paid ? '' : 'coral-pulse'}`} aria-labelledby="result-title">
    {paid && <div className="result-flare" aria-hidden="true" />}
    <div className="result-hero">
      <span className="result-mark" aria-hidden="true">{paid ? <CheckCircle2 size={36} /> : <XCircle size={36} />}</span>
      <div>
        <h2 id="result-title">{paid ? 'Paid' : 'Not paid'}</h2>
        <p>{paid ? `${number(deal.amount)} credits left trust and went to the worker.` : `${number(deal.amount)} credits went back to the buyer after the third failed try.`}</p>
      </div>
    </div>
    {!paid && receipt && <FixList receipt={receipt} rules={deal.rules} mode={mode} />}
    {receipt ? <ReceiptDetail deal={deal} receipt={receipt} mode={mode} /> : <p className="muted">No receipt is recorded for this deal.</p>}
  </section>;
}

function TamperChecksPanel({ items }) {
  const blocked = items?.filter(item => !item.paid).length ?? 0;
  return <section className="step-panel simulation-panel" aria-labelledby="simulation-title">
    <div className="tamper-hero">
      <span className="tamper-shield" aria-hidden="true"><ShieldCheck size={26} /></span>
      <div>
        <h2 id="simulation-title">Tamper checks</h2>
        <p>{items ? `${blocked} of ${items.length} tricks were blocked. None of them got paid.` : 'Running tamper checks...'}</p>
      </div>
    </div>
    <p className="step-intro">A simulation on sample data only. These isolated runs use the built-in sample CSVs and an in-memory ledger, so they never touch real Box files or your balances.</p>
    <div className="tamper-list">
      {items?.map(item => <article className="tamper-card" key={item.id}>
        <div className="tamper-head"><strong>{item.title}</strong><span className={`outcome-pill ${item.paid ? 'is-paid' : 'is-blocked'}`}>{item.paid ? 'Paid' : <><ShieldCheck size={13} aria-hidden="true" /> Blocked, not paid</>}</span></div>
        <p>{item.detail}</p>
      </article>)}
    </div>
  </section>;
}

export default function WorkspaceApp() {
  const [state, setState] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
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
  const [voiceResult, setVoiceResult] = useState(null);
  const lastAction = useRef(Date.now());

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
  }, []);

  // Only poll while a deal can change, and stop when the page is hidden or left alone, so the Sprite can sleep.
  const checking = state?.deals.some(deal => deal.checking) ?? false;
  const locked = state?.deals.some(deal => deal.status === 'locked') ?? false;
  useEffect(() => {
    if (!locked) return undefined;
    const timer = setInterval(() => {
      if (document.hidden || Date.now() - lastAction.current > 15 * 60 * 1000) return;
      refresh().catch(() => {});
    }, checking ? 1500 : 10000);
    return () => clearInterval(timer);
  }, [checking, locked]);

  async function run(kind, fn) {
    lastAction.current = Date.now();
    setBusy(kind); setError('');
    try { await fn(); await refresh(); } catch (err) { setError(err.message); } finally { setBusy(''); }
  }

  const loadRows = csv => { api('/api/rules/parse', { sampleCsv: csv }).then(data => {
    setHeaders(data.headers); setRows(data.rows);
    setLabels(old => data.rows.map((_, index) => old[index] ?? 'good'));
    setPreview(null); setError('');
  }).catch(err => setError(err.message)); };

  const infer = () => run('infer', async () => {
    const result = await api('/api/rules/infer', { sampleCsv, labels, minContacts: Number(minContacts) });
    setPreview(result);
  });

  const voiceFill = transcript => run('voice', async () => {
    setVoiceResult(null);
    const result = await api('/api/rules/voice-fill', { transcript, sampleCsv, labels });
    const nextLabels = result.labels ?? result.rows.map((_, index) => labels[index] ?? 'good');
    const nextMin = result.minContacts ?? Number(minContacts);
    setHeaders(result.headers); setRows(result.rows); setLabels(nextLabels);
    if (result.title) setTitle(result.title);
    if (result.amount) setAmount(String(result.amount));
    if (result.minContacts) setMinContacts(String(result.minContacts));
    const items = [result.title && `Deal name: ${result.title}`, result.amount && `${number(result.amount)} credits`, result.minContacts && `At least ${number(result.minContacts)} rows`,
      result.labels && `${result.labels.filter(label => label === 'bad').length} of ${result.labels.length} sample rows marked bad`].filter(Boolean);
    setVoiceResult({ transcript, items: items.length ? items : ['Nothing in it changed the form'], unsupported: result.unsupported });
    try { setPreview(await api('/api/rules/infer', { sampleCsv, labels: nextLabels, minContacts: nextMin })); } catch { setPreview(null); }
  });

  const create = () => run('create', async () => {
    const deal = await api('/api/deals', { title, amount: Number(amount), minContacts: Number(minContacts), sampleCsv, labels });
    setSelectedId(deal.id);
    setPreview({ rules: deal.rules, explanations: deal.explanations, unexplainedBadRows: deal.unexplainedBadRows });
  });

  const approve = (id, role) => run(`approve-${role}`, async () => { await api(`/api/deals/${id}/approve`, { role }); setSelectedId(id); });
  const deliver = (id, sample) => run('deliver', async () => { await api(`/api/deals/${id}/send`, { sample }); setSelectedId(id); });
  const reset = () => { if (window.confirm('Start over? This clears your deals and gives you 1,000 pretend credits again.')) run('reset', async () => { await api('/api/reset', {}); setSelectedId(null); setPreview(null); setSampleCsv(defaultSampleCsv); setMinContacts('3'); setActiveTab('workspace'); const parsed = await api('/api/rules/parse', { sampleCsv: defaultSampleCsv }); setHeaders(parsed.headers); setRows(parsed.rows); setLabels(defaultLabels); }); };
  const selectDeal = id => { setSelectedId(id); setPreview(null); setActiveTab('workspace'); };
  const newDeal = () => { setSelectedId(null); setPreview(null); setActiveTab('workspace'); };

  const selected = selectedId && state ? state.deals.find(deal => deal.id === selectedId) ?? null : null;
  const step = !selected ? 'teach' : selected.status === 'draft' ? 'approve' : selected.status === 'locked' ? 'deliver' : 'result';

  // Bring the money track and result into view when a check finishes.
  const checkedCount = selected?.attempts?.length ?? 0;
  const lastCheck = useRef({ id: null, count: 0 });
  useEffect(() => {
    const previous = lastCheck.current;
    lastCheck.current = { id: selectedId, count: checkedCount };
    if (previous.id !== selectedId || checkedCount <= previous.count) return;
    const smooth = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    document.querySelector('.money-track')?.scrollIntoView({ behavior: smooth ? 'smooth' : 'auto', block: 'start' });
  }, [selectedId, checkedCount]);

  const modeLabel = state?.mode === 'box' ? 'Box connected' : 'Local demo';
  return <div className="app-shell">
    <aside className="sidebar">
      <a className="workspace-home" href="/" aria-label="Azukari home"><Brand /></a>
      {state && <DealRail deals={state.deals} selectedId={selectedId} onSelect={selectDeal} onNew={newDeal} />}
      <div className="sidebar-foot">
        <span className="mode"><i aria-hidden="true" />{state ? modeLabel : 'Connecting'}</span>
        {state && <button className="reset" type="button" disabled={Boolean(busy)} onClick={reset}><RotateCcw size={15} aria-hidden="true" /> Start over</button>}
        <p>Pretend credits only. This workspace is private to your browser.</p>
      </div>
    </aside>
    <main className="workspace">
      <header className="page-intro">
        <div>
          <h1>Escrow workspace</h1>
          <p>You play both the buyer and the worker. Credits sit in trust until a delivery passes the rules you both approved.</p>
        </div>
        <div className="page-tabs" role="tablist" aria-label="Views">
          <button type="button" role="tab" aria-selected={activeTab === 'workspace'} className="page-tab" onClick={() => setActiveTab('workspace')}>Workspace</button>
          <button type="button" role="tab" aria-selected={activeTab === 'simulation'} className="page-tab" onClick={() => setActiveTab('simulation')}>Tamper checks</button>
        </div>
      </header>
      {error && <div className="error" role="alert">{error}</div>}
      {!state ? <WorkspaceLoading /> : activeTab === 'simulation'
        ? <div className="main-column" role="tabpanel" aria-label="Tamper checks"><TamperChecksPanel items={tamper} /></div>
        : <div className="deal-layout" role="tabpanel" aria-label="Workspace">
          <Stepper step={step} deal={selected} />
          <div className="money-track-wrap"><MoneyTrack deal={selected} state={state} proposedAmount={amount} /></div>
          <div className="main-column">
            {step === 'teach' && <TeachPanel state={state} busy={busy} title={title} setTitle={setTitle} amount={amount} setAmount={setAmount}
              minContacts={minContacts} setMinContacts={value => { setMinContacts(value); setPreview(null); }}
              sampleCsv={sampleCsv} setSampleCsv={value => { setSampleCsv(value); setPreview(null); }} headers={headers} rows={rows} labels={labels} setLabels={setLabels}
              preview={preview} onLoadRows={loadRows} onInfer={infer} onCreate={create} voiceResult={voiceResult} onVoiceFill={voiceFill} />}
            {step === 'approve' && <ApprovalPanel key={`approve-${selected.id}`} deal={selected} busy={busy} onApprove={approve} />}
            {step === 'deliver' && <DeliveryPanel key={`deliver-${selected.id}`} deal={selected} mode={state.mode} sendsLeft={state.sendsLeft} boxWaking={state.boxWaking} busy={busy} onDeliver={deliver} />}
            {step === 'result' && <ResultPanel key={`result-${selected.id}-${selected.status}`} deal={selected} mode={state.mode} />}
          </div>
          <RulesPanel preview={preview} deal={selected} />
        </div>}
    </main>
  </div>;
}

function WorkspaceLoading() {
  return <div className="workspace-loading" role="status">
    <span className="loading-bar" aria-hidden="true" />
    <span>Opening your private workspace...</span>
  </div>;
}
