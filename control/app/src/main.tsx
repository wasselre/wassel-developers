// Browser entry point for the control app, using the repository's Tailwind theme and React runtime.
import React from 'react';
import ReactDOM from 'react-dom/client';
import '../../../src/index.css';
import App from './App';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
