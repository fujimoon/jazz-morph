import { useEffect, useState } from 'react';
import { useStore } from './state/store';
import { AudioPanel } from './components/AudioPanel';
import { PerformPanel } from './components/PerformPanel';
import { GenomePanel } from './components/GenomePanel';
import { EmergencePanel } from './components/EmergencePanel';
import { PianoKeyboard } from './components/PianoKeyboard';

const TABS = [
  { id: 'audio', step: '1–3', label: '音源とエディット' },
  { id: 'perform', step: '4–5', label: '採譜と演奏' },
  { id: 'genome', step: '6', label: '数値表現' },
  { id: 'emergence', step: '7', label: '創発と学習' },
] as const;

type TabId = (typeof TABS)[number]['id'];

export interface AppProps {
  /** Shown in the header, e.g. "Desktop (Electron)". */
  hostLabel?: string;
}

export function App({ hostLabel }: AppProps) {
  const [tab, setTab] = useState<TabId>('audio');
  const toast = useStore((s) => s.toast);
  const bridge = useStore((s) => s.bridge);
  const playing = useStore((s) => s.playing);
  const activePitches = useStore((s) => s.activePitches);
  const fileName = useStore((s) => s.fileName);
  const scoreNotes = useStore((s) => s.score?.notes.length ?? 0);
  const generation = useStore((s) => s.evoGeneration);
  const [toastVisible, setToastVisible] = useState(false);

  useEffect(() => {
    if (!toast) return;
    setToastVisible(true);
    const t = setTimeout(() => setToastVisible(false), 5200);
    return () => clearTimeout(t);
  }, [toast]);

  return (
    <div className="app">
      <header className="app-header">
        <div>
          <h1 className="app-title">
            Jazz <span>Morph</span>
          </h1>
          <div className="app-subtitle">
            mp3 → 楽譜 → 数値 → 創発的な再演奏
          </div>
        </div>
        <div className="header-spacer" />
        <span className="badge">{hostLabel ?? (bridge.name === 'desktop' ? 'Desktop' : 'Web')}</span>
        {fileName ? <span className="badge">{fileName}</span> : null}
        {scoreNotes > 0 ? <span className="badge">{scoreNotes} notes</span> : null}
        {generation > 0 ? <span className="badge">gen {generation}</span> : null}
      </header>

      <nav className="tabs" role="tablist">
        {TABS.map((t) => (
          <button
            key={t.id}
            className="tab"
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => setTab(t.id)}
          >
            <span className="tab-step">{t.step}</span>
            {t.label}
          </button>
        ))}
      </nav>

      <main className="app-body">
        {tab === 'audio' ? <AudioPanel /> : null}
        {tab === 'perform' ? <PerformPanel /> : null}
        {tab === 'genome' ? <GenomePanel /> : null}
        {tab === 'emergence' ? <EmergencePanel /> : null}

        {/* The keyboard follows you across tabs while something is playing. */}
        {playing && tab !== 'perform' ? (
          <section className="panel" style={{ marginTop: 14 }}>
            <div className="panel-head">
              <h2 className="panel-title">演奏中</h2>
            </div>
            <PianoKeyboard active={activePitches} height={70} />
          </section>
        ) : null}
      </main>

      {toast && toastVisible ? (
        <div className={`toast ${toast.kind}`} onClick={() => setToastVisible(false)}>
          {toast.message}
        </div>
      ) : null}
    </div>
  );
}
