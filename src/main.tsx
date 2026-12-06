import './lib/isolation/browser';
// Start reading the device caches (IndexedDB) before the rest of the app loads.
import './devicePrefetch';
import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { UndoProvider } from './components/ui/standard/UndoProvider';
import './index.css';
import './brand.css';
// One link look app-wide (owner UI rule 7): the `standard-link` class.
import './components/ui/standard/Link.css';
import './lib/i18n';
import { useAppStore } from './stores/appStore';
import { installViewportHeightVar } from './lib/viewportHeight';

// Keep --app-height in sync with the visual viewport (shrinks when the on-screen
// keyboard opens) so full-screen surfaces keep their composer above the keyboard.
installViewportHeightVar();

// Entry and lazy-module recovery runs in index.html before these imports can fail.

// DEV-only debug handle so local browser-driven tests (Claude preview tooling)
// can read/inject store state without an authenticated backend. Dead code in
// production builds (import.meta.env.DEV is statically false).
if (import.meta.env.DEV) {
  (window as unknown as Record<string, unknown>).__appStore = useAppStore;
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <UndoProvider>
      <App />
    </UndoProvider>
  </React.StrictMode>,
);
