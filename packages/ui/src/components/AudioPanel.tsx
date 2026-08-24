import { useEffect, useState } from 'react';
import { useStore } from '../state/store';
import { SAMPLE_CATALOG } from '../platform';
import { Slider } from './Slider';
import { Waveform } from './Waveform';

export function AudioPanel() {
  const s = useStore();
  const [samples, setSamples] = useState(SAMPLE_CATALOG);
  const [dragOver, setDragOver] = useState(false);

  useEffect(() => {
    s.bridge
      .listSamples()
      .then(setSamples)
      .catch(() => setSamples(SAMPLE_CATALOG));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const hasAudio = s.sourceBuffer !== null;

  return (
    <div className="grid side">
      <div className="grid">
        <section className="panel">
          <div className="panel-head">
            <h2 className="panel-title">1. 音源</h2>
            <span className="panel-note">
              mp3 / wav / m4a などブラウザがデコードできる形式に対応
            </span>
          </div>

          <div
            className={`dropzone ${dragOver ? 'over' : ''}`}
            onDragOver={(e) => {
              e.preventDefault();
              setDragOver(true);
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragOver(false);
              const file = e.dataTransfer.files[0];
              if (file) void s.loadFile(file);
            }}
          >
            ここに音声ファイルをドロップ、または
            <br />
            <input
              type="file"
              accept="audio/*,.mp3,.wav,.m4a,.ogg,.flac"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void s.loadFile(file);
              }}
              style={{ marginTop: 6 }}
            />
          </div>

          <div className="panel-head" style={{ marginTop: 14 }}>
            <h2 className="panel-title">同梱サンプル</h2>
          </div>
          <div className="sample-list">
            {samples.map((sample) => (
              <div className="sample" key={sample.file}>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div className="sample-label">{sample.label}</div>
                  <div className="sample-note">{sample.note}</div>
                </div>
                <button onClick={() => void s.loadSample(sample.file)}>読み込む</button>
              </div>
            ))}
          </div>
          <p className="note-block" style={{ marginTop: 10 }}>
            著名ジャズ曲の<b>市販録音</b>は著作隣接権があるため同梱できません。かわりに
            パブリックドメイン曲（When the Saints Go Marching In）と本リポジトリ用に書いた
            12小節ブルースを、内蔵ソフトシンセでピアノトリオとして合成した mp3 を同梱しています。
            もちろん手持ちの mp3 をそのまま読み込めます。
          </p>
        </section>

        <section className="panel">
          <div className="panel-head">
            <h2 className="panel-title">2. 波形</h2>
            <span className="panel-note">
              {s.fileName ?? '未読み込み'}
              {s.sourceBuffer
                ? ` · ${s.sourceBuffer.duration.toFixed(2)}s · ${s.sourceBuffer.sampleRate}Hz · ${s.sourceBuffer.numberOfChannels}ch`
                : ''}
            </span>
          </div>
          <Waveform
            peaks={s.peaks}
            onsets={s.onsetTimes}
            durationSec={s.sourceBuffer?.duration ?? 0}
            label="original"
          />
          <div style={{ height: 8 }} />
          <Waveform
            peaks={s.editedPeaks}
            color="#4ec9b0"
            label={
              s.editedBuffer
                ? `edited · ${s.editedBuffer.duration.toFixed(2)}s · ${s.editedBuffer.numberOfChannels}ch`
                : 'edited (未レンダリング)'
            }
          />
          <div className="row" style={{ marginTop: 10 }}>
            <button
              disabled={!hasAudio}
              onClick={() =>
                s.audioPreviewing === 'source' ? s.stopPreview() : void s.previewAudio('source')
              }
            >
              {s.audioPreviewing === 'source' ? '■ 停止' : '▶ 元音源'}
            </button>
            <button
              disabled={!s.editedBuffer}
              onClick={() =>
                s.audioPreviewing === 'edited' ? s.stopPreview() : void s.previewAudio('edited')
              }
            >
              {s.audioPreviewing === 'edited' ? '■ 停止' : '▶ 編集後'}
            </button>
            <span className="spacer" />
            <button disabled={!s.editedBuffer && !hasAudio} onClick={() => void s.exportAudio('mp3')}>
              mp3 書き出し
            </button>
            <button disabled={!s.editedBuffer && !hasAudio} onClick={() => void s.exportAudio('wav')}>
              wav 書き出し
            </button>
          </div>
        </section>
      </div>

      <section className="panel">
        <div className="panel-head">
          <h2 className="panel-title">3. 音源エディット</h2>
        </div>
        <Slider
          label="ピッチ"
          hint="半音単位。長さは変わりません"
          min={-12}
          max={12}
          step={0.25}
          value={s.audioEdit.pitchSemitones}
          onChange={(v) => s.setAudioEdit({ pitchSemitones: v })}
        />
        <Slider
          label="テンポ"
          hint="倍率。音高は変わりません"
          min={0.5}
          max={2}
          step={0.01}
          value={s.audioEdit.tempoRatio}
          onChange={(v) => s.setAudioEdit({ tempoRatio: v })}
        />
        <Slider
          label="低音 (Bass)"
          hint="220Hz ローシェルフ dB"
          min={-18}
          max={18}
          step={0.5}
          value={s.audioEdit.bassDb}
          onChange={(v) => s.setAudioEdit({ bassDb: v })}
        />
        <Slider
          label="中音 (Mid)"
          hint="1.2kHz ピーキング dB"
          min={-18}
          max={18}
          step={0.5}
          value={s.audioEdit.midDb}
          onChange={(v) => s.setAudioEdit({ midDb: v })}
        />
        <Slider
          label="高音 (Treble)"
          hint="3.8kHz ハイシェルフ dB"
          min={-18}
          max={18}
          step={0.5}
          value={s.audioEdit.trebleDb}
          onChange={(v) => s.setAudioEdit({ trebleDb: v })}
        />
        <Slider
          label="ステレオ幅"
          hint="0=モノ 1=原音 2=強調"
          min={0}
          max={2}
          step={0.01}
          value={s.audioEdit.stereoWidth}
          onChange={(v) => s.setAudioEdit({ stereoWidth: v })}
        />
        <Slider
          label="残響"
          hint="合成インパルスによるルーム"
          min={0}
          max={1}
          step={0.01}
          value={s.audioEdit.reverbMix}
          onChange={(v) => s.setAudioEdit({ reverbMix: v })}
        />
        <Slider
          label="出力ゲイン"
          hint="dB"
          min={-24}
          max={12}
          step={0.5}
          value={s.audioEdit.outputGainDb}
          onChange={(v) => s.setAudioEdit({ outputGainDb: v })}
        />

        <div className="row" style={{ marginTop: 12 }}>
          <button
            className="primary"
            disabled={!hasAudio || s.audioRendering}
            onClick={() => void s.renderAudio()}
          >
            {s.audioRendering ? `処理中… ${s.audioRenderStage}` : '編集を反映する'}
          </button>
          <button className="ghost" onClick={() => s.resetAudioEdit()}>
            リセット
          </button>
        </div>
        {s.audioRendering ? (
          <div className="progress" style={{ marginTop: 8 }}>
            <i style={{ width: '65%' }} />
          </div>
        ) : null}
        <p className="note-block" style={{ marginTop: 10 }}>
          ピッチとテンポは独立しています。位相ボコーダで時間伸縮したうえで再サンプリングするため、
          ピッチを動かしても曲の長さは変わりません。長い音源では「編集を反映する」に数秒かかります。
        </p>
      </section>
    </div>
  );
}
