import React, { lazy, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/schibsted-grotesk/index.css';
import Landing from './landing.jsx';
import { ClickSpark } from './components/click-spark.tsx';
import './backdrop.css';

const Workspace = lazy(() => import('./workspace.jsx'));
const path = window.location.pathname.replace(/\/$/, '') || '/';

createRoot(document.getElementById('root')).render(<>
  {path === '/workspace'
    ? <Suspense fallback={<p role="status" style={{ margin: 0, minHeight: '100vh', display: 'grid', placeItems: 'center', color: '#A39C8F', font: '500 15px "Schibsted Grotesk Variable", system-ui, sans-serif' }}>Opening your private workspace…</p>}><Workspace /></Suspense>
    : <Landing />}
  <ClickSpark />
</>);
