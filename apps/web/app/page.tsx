'use client';

import dynamic from 'next/dynamic';

// The whole app touches Web Audio and canvas, so it is client-only.
const App = dynamic(() => import('@jazz-morph/ui').then((m) => ({ default: m.App })), {
  ssr: false,
  loading: () => (
    <div style={{ padding: 24, color: '#98a2b3', fontFamily: 'system-ui, sans-serif' }}>
      読み込み中…
    </div>
  ),
});

export default function Page() {
  return <App hostLabel="Web (Next.js)" />;
}
