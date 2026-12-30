import React, { lazy, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/schibsted-grotesk/index.css';
import Landing from './landing.jsx';

const Workspace = lazy(() => import('./workspace.jsx'));
const path = window.location.pathname.replace(/\/$/, '') || '/';

createRoot(document.getElementById('root')).render(
  path === '/workspace'
    ? <Suspense fallback={<p role="status">Loading workspace…</p>}><Workspace /></Suspense>
    : <Landing />,
);
