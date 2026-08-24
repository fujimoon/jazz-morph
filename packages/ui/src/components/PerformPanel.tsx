import { keyName } from '@jazz-morph/core';
import { useStore } from '../state/store';
import { PianoKeyboard } from './PianoKeyboard';
import { ScoreView } from './ScoreView';

function fmt(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m}:${s.toString().padStart(2, '0')}`;
}

/** Transcription, transport, the staff view and the keyboard that lights up. */
export function PerformPanel() {
  const s = useStore();
  const hasAudio = s.sourceBuffer !== null;
  const hasScore = s.score !== null;

  return (
    <div className="grid">
      <section className="panel">
        <div className="panel-head">
          <h2 className="panel-title">4. 採譜（mp3 → 楽譜）</h2>
          <span className="panel-note">
            オンセット検出 → 倍音和による多重ピッチ推定 → 拍グリッド量子化 → 調推定
          </span>
        </div>
        <div className="row">
          <button
            className="primary"
            disabled={!hasAudio || s.transcribing}
            onClick={() => void s.runTranscription()}
          >
            {s.transcribing ? `解析中… ${s.transcribeStage}` : '採譜する'}
          </button>
          {s.editedBuffer ? (
            <span className="badge">編集後の音源を解析します</span>
          ) : (
            <span className="badge">元音源を解析します</span>
          )}
          <span className="spacer" />
          <button disabled={!hasScore} onClick={() => void s.exportPdf()}>
            楽譜 PDF を書き出し
          </button>
        </div>
        {s.transcribing ? (
          <div className="progress" style={{ marginTop: 10 }}>
            <i style={{ width: `${Math.round(s.transcribeProgress * 100)}%` }} />
          </div>
        ) : null}

        {s.reference ? (
          <div className="stat-grid" style={{ marginTop: 12 }}>
            <div className="stat">
              <div className="stat-label">推定 BPM</div>
              <div className="stat-value">{s.detectedBpm.toFixed(1)}</div>
            </div>
            <div className="stat">
              <div className="stat-label">調</div>
              <div className="stat-value" style={{ fontSize: 12 }}>
                {keyName(s.reference.keyFifths)}
              </div>
            </div>
            <div className="stat">
              <div className="stat-label">オンセット</div>
              <div className="stat-value">{s.onsetTimes.length}</div>
            </div>
            <div className="stat">
              <div className="stat-label">採譜音数</div>
              <div className="stat-value">{s.reference.notes.length}</div>
            </div>
            <div className="stat">
              <div className="stat-label">現在の音数</div>
              <div className="stat-value">{s.score?.notes.length ?? 0}</div>
            </div>
            {s.critic ? (
              <div className="stat">
                <div className="stat-label">音楽性スコア</div>
                <div className="stat-value">{s.critic.total.toFixed(3)}</div>
                <div className="meter">
                  <i style={{ width: `${Math.round(s.critic.total * 100)}%` }} />
                </div>
              </div>
            ) : null}
          </div>
        ) : null}
      </section>

      <section className="panel">
        <div className="panel-head">
          <h2 className="panel-title">5. 演奏</h2>
          <span className="panel-note">
            楽譜と演奏パラメータから内蔵シンセで演奏し、鳴っている鍵盤が光ります
          </span>
        </div>

        <div className="row">
          <button
            className="primary"
            disabled={!hasScore}
            onClick={() => (s.playing ? s.pause() : void s.play())}
          >
            {s.playing ? '⏸ 一時停止' : '▶ 演奏'}
          </button>
          <button disabled={!hasScore} onClick={() => s.stopPlayback()}>
            ■ 停止
          </button>
          <span className="kv" style={{ marginLeft: 6 }}>
            <b>{fmt(s.positionSec)}</b> / {fmt(s.durationSec)} · 拍{' '}
            <b>{s.currentBeat.toFixed(2)}</b>
          </span>
          <span className="spacer" />
          <div className="pill-row">
            {s.activePitches.length === 0 ? (
              <span className="pill">—</span>
            ) : (
              s.activePitches.slice(0, 8).map((p) => (
                <span className="pill hot" key={p}>
                  {p}
                </span>
              ))
            )}
          </div>
        </div>

        <input
          type="range"
          min={0}
          max={Math.max(0.1, s.durationSec)}
          step={0.01}
          value={Math.min(s.positionSec, s.durationSec)}
          disabled={!hasScore}
          onChange={(e) => s.seek(Number(e.target.value))}
          style={{ width: '100%', marginTop: 10 }}
        />

        <div style={{ marginTop: 12 }}>
          <ScoreView
            score={s.score}
            currentBeat={s.currentBeat}
            activePitches={s.activePitches}
            playing={s.playing}
          />
        </div>

        <div style={{ marginTop: 12 }}>
          <PianoKeyboard active={s.activePitches} />
        </div>
      </section>
    </div>
  );
}
