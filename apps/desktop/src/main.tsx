import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from '@jazz-morph/ui';
import '@jazz-morph/ui/styles.css';

const container = document.getElementById('root');
if (!container) throw new Error('#root が見つかりません');

createRoot(container).render(
  <StrictMode>
    <App hostLabel="Desktop (Electron)" />
  </StrictMode>,
);
