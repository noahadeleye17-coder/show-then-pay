import React from 'react';
import { ArrowDown, ArrowRight, Check, Cloud, FileCheck2, FolderInput, ListChecks, LockKeyhole, ReceiptText } from 'lucide-react';
import './landing.css';

const steps = [
  { icon: ListChecks, title: 'Agree on the rules', text: 'Label sample rows and set the minimum. Both sides approve the rules before credits lock.' },
  { icon: FileCheck2, title: 'Deliver and check', text: 'The agent checks the CSV against the agreed rules and returns a fix list when needed.' },
  { icon: ReceiptText, title: 'Settle with a receipt', text: 'A passing delivery releases credits. After three failed attempts, credits return to the buyer.' },
];

const runtime = [
  { icon: FolderInput, title: 'Box Inbox', text: 'Delivery CSV arrives' },
  { icon: Cloud, title: 'Fly Sprite', text: 'Agent checks the rules' },
  { icon: ReceiptText, title: 'Box Receipts', text: 'Receipt saved to Box' },
];

function Logo() {
  return <a className="lp-brand" href="/" aria-label="Azukari home"><img className="lp-brand-mark" src="/logo.svg" alt="" aria-hidden="true" />Azukari</a>;
}

function Preview() {
  const stages = [
    { icon: LockKeyhole, name: 'Credits locked', note: '120 CR reserved', state: 'locked', arrive: '0.55s' },
    { icon: FileCheck2, name: 'CSV checked', note: 'Rules passed', state: 'checked', arrive: '2.4s' },
    { icon: Check, name: 'Credits released', note: '120 CR to worker', state: 'released', arrive: '3.85s' },
  ];
  return <div className="lp-preview" aria-label="Illustrative deal preview">
    <div className="lp-preview-head"><div><span className="lp-preview-kicker">Deal preview</span><strong>Contact list delivery</strong></div><span className="lp-example">Example</span></div>
    <div className="lp-stages"><span className="lp-preview-light" aria-hidden="true" />{stages.map(({ icon: Icon, name, note, state, arrive }, index) => <div className={`lp-stage ${state}`} key={name} style={{ '--arrive': arrive }}>
      <span className="lp-stage-icon"><Icon size={21} strokeWidth={2} aria-hidden="true" /></span>
      <span className="lp-stage-index">0{index + 1}</span><strong>{name}</strong><small>{note}</small>
    </div>)}</div>
    <div className="lp-preview-foot"><ReceiptText size={16} aria-hidden="true" /><span>Receipt recorded</span><span className="lp-preview-success"><Check size={13} aria-hidden="true" /> Released</span></div>
  </div>;
}

export default function Landing() {
  return <div className="lp-page">
    <header className="lp-header"><div className="lp-nav"><Logo /><nav aria-label="Main navigation"><a className="lp-nav-link" href="#how-it-works">How it works</a><a className="lp-nav-cta" href="/workspace">Workspace <ArrowRight size={16} aria-hidden="true" /></a></nav></div></header>
    <main>
      <section className="lp-hero" aria-labelledby="lp-title">
        <div className="lp-hero-copy"><div className="lp-kicker"><span /> Runs on Fly Sprites + Box</div>
          <h1 id="lp-title">Pay for work that <em>passes.</em></h1>
          <p>Agree on the rules, deliver a CSV, and let the agent settle the credits with a clear receipt.</p>
          <div className="lp-actions"><a className="lp-primary" href="/workspace">Open workspace <ArrowRight size={18} aria-hidden="true" /></a><a className="lp-secondary" href="#how-it-works">See how it works <ArrowDown size={16} aria-hidden="true" /></a></div>
          <div className="lp-disclaimer">Azukari (<span lang="ja">預かり</span>) is Japanese for something held in trust <span aria-hidden="true">·</span> Pretend credits only</div>
        </div>
        <Preview />
      </section>
      <section className="lp-how" id="how-it-works" aria-labelledby="lp-how-title">
        <div className="lp-section-heading"><span className="lp-section-kicker">The workflow</span><h2 id="lp-how-title">From agreement to receipt</h2><p>Three steps keep the outcome easy to follow.</p></div>
        <div className="lp-step-grid">{steps.map(({ icon: Icon, title, text }, index) => <article className="lp-step" key={title}>
          <div className="lp-step-top"><span className="lp-step-icon"><Icon size={22} aria-hidden="true" /></span><span>0{index + 1}</span></div><h3>{title}</h3><p>{text}</p>
        </article>)}</div>
      </section>
      <section className="lp-where" id="where-it-runs" aria-labelledby="lp-where-title">
        <div className="lp-section-heading"><span className="lp-section-kicker">Where it runs</span><h2 id="lp-where-title">Agent on a Sprite, files in Box</h2>
          <p>The agent runs on a Fly Sprite. It reads deliveries from a Box Inbox through the Sprites connector, so no Box key is stored on the machine, and saves receipts back to Box.</p></div>
        <div className="lp-runtime">{runtime.map(({ icon: Icon, title, text }, index) => <React.Fragment key={title}>
          <div className="lp-runtime-node"><span><Icon size={20} aria-hidden="true" /></span><div><strong>{title}</strong><small>{text}</small></div></div>
          {index < runtime.length - 1 && <ArrowRight className="lp-runtime-arrow" size={17} aria-hidden="true" />}
        </React.Fragment>)}</div>
      </section>
      <section className="lp-faq" aria-labelledby="lp-faq-title">
        <div className="lp-section-heading"><span className="lp-section-kicker">Good to know</span><h2 id="lp-faq-title">Before you start</h2></div>
        <div className="lp-questions">
          <details><summary>Is this real money?</summary><p>No. The workspace uses pretend credits so you can explore the escrow flow.</p></details>
          <details><summary>What can I deliver?</summary><p>CSV files. The agent evaluates the rows against the rules agreed for the deal.</p></details>
          <details><summary>What happens if a file fails?</summary><p>The worker gets a fix list and can resubmit. After three failed attempts, the buyer receives the credits back.</p></details>
        </div>
      </section>
      <section className="lp-last"><div><span className="lp-section-kicker">Try the demo</span><h2>Ready to create a deal?</h2></div><a className="lp-primary" href="/workspace">Open workspace <ArrowRight size={18} aria-hidden="true" /></a></section>
    </main>
    <footer className="lp-footer"><div><Logo /><span>CSV escrow demo · Hack-mas</span></div></footer>
  </div>;
}
