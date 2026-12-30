import React from 'react';
import { ArrowDown, ArrowRight, Check, Cloud, FileCheck2, FolderInput, ListChecks, LockKeyhole, Plus, ReceiptText, ShieldCheck } from 'lucide-react';
import { FlipText } from './components/flip-text.tsx';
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
    { icon: LockKeyhole, name: 'Held in trust', note: '120 CR set aside', state: 'locked', arrive: '0.55s' },
    { icon: FileCheck2, name: 'CSV checked', note: 'Rules passed', state: 'checked', arrive: '2.4s' },
    { icon: Check, name: 'Credits released', note: '120 CR to worker', state: 'released', arrive: '3.85s' },
  ];
  return <div className="lp-preview" aria-label="Illustrative deal preview">
    <div className="lp-preview-head"><div><span className="lp-preview-kicker">Example deal</span><strong>Contact list delivery</strong></div></div>
    <div className="lp-stages"><span className="lp-preview-light" aria-hidden="true" />{stages.map(({ icon: Icon, name, note, state, arrive }, index) => <div className={`lp-stage ${state}`} key={name} style={{ '--arrive': arrive }}>
      <span className="lp-stage-icon"><Icon size={21} strokeWidth={2} aria-hidden="true" /></span>
      <span className="lp-stage-index">0{index + 1}</span><strong>{name}</strong><small>{note}</small>
    </div>)}</div>
    <div className="lp-preview-foot"><ReceiptText size={16} aria-hidden="true" /><span>Receipt chained and saved to Box</span><span className="lp-preview-success"><Check size={13} aria-hidden="true" /> Released</span></div>
    <div className="lp-seal" aria-hidden="true"><strong>PAID</strong><span lang="ja">預かり済</span></div>
  </div>;
}

export default function Landing() {
  return <div className="lp-page">
    <header className="lp-header"><div className="lp-nav"><Logo /><nav aria-label="Main navigation"><a className="lp-nav-link" href="#how-it-works">How it works</a><a className="lp-nav-cta" href="/workspace">Workspace <ArrowRight size={16} aria-hidden="true" /></a></nav></div></header>
    <main>
      <section className="lp-hero" aria-labelledby="lp-title">
        <div className="lp-hero-copy"><div className="lp-kicker"><span /> Runs on Fly Sprites + Box</div>
          <h1 id="lp-title">Pay for work that <em><span className="sr-only">passes.</span><span aria-hidden="true"><FlipText duration={3.2}>passes.</FlipText></span></em></h1>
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
      <section className="lp-shot" aria-labelledby="lp-shot-title">
        <div className="lp-section-heading"><span className="lp-section-kicker">The workspace</span><h2 id="lp-shot-title">Every deal ends in a receipt you can check</h2>
          <p>You play both sides. Teach the rules from sample rows, approve them, send a file, and watch the credits move from the buyer, into trust, and out to the worker.</p></div>
        <figure className="lp-shot-frame">
          <img src="/workspace-paid.webp" width="1440" height="1200" alt="The Azukari workspace after a passing delivery: a receipt slip stamped PAID, 120 credits moved to the worker, and the five agreed rules beside it." loading="lazy" />
        </figure>
        <ul className="lp-proof">
          <li><ShieldCheck size={18} aria-hidden="true" /><span><strong>Tamper checks built in.</strong> A changed file, a reused delivery or a "pay me" cell never gets paid.</span></li>
          <li><ReceiptText size={18} aria-hidden="true" /><span><strong>Chained receipts.</strong> Each receipt carries the file's SHA-256 and the hash of the one before it.</span></li>
          <li><FileCheck2 size={18} aria-hidden="true" /><span><strong>Fix lists, not dead ends.</strong> A failed file gets row-by-row fixes and up to three tries.</span></li>
        </ul>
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
          <details><summary>Is this real money?<Plus size={18} aria-hidden="true" /></summary><p>No. The workspace uses pretend credits so you can explore the escrow flow.</p></details>
          <details><summary>What can I deliver?<Plus size={18} aria-hidden="true" /></summary><p>CSV files. The agent evaluates the rows against the rules agreed for the deal.</p></details>
          <details><summary>What happens if a file fails?<Plus size={18} aria-hidden="true" /></summary><p>The worker gets a fix list and can resubmit. After three failed attempts, the buyer receives the credits back.</p></details>
        </div>
      </section>
      <section className="lp-last"><div><span className="lp-section-kicker">Try the demo</span><h2>Ready to create a deal?</h2></div><a className="lp-primary" href="/workspace">Open workspace <ArrowRight size={18} aria-hidden="true" /></a></section>
    </main>
    <footer className="lp-footer"><div>
      <div className="lp-footer-brand"><Logo /><p>Azukari (<span lang="ja">預かり</span>) means something held in trust. A CSV escrow demo with pretend credits, built for Fly.io Hack-mas.</p></div>
      <nav aria-label="Footer"><a href="#how-it-works">How it works</a><a href="#where-it-runs">Where it runs</a><a href="/workspace">Open workspace</a></nav>
    </div></footer>
  </div>;
}
