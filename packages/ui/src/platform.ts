/**
 * The one seam between the shared UI and its two hosts.
 *
 * The web build downloads through an anchor and fetches samples over HTTP;
 * the Electron build writes through a save dialog on the main process and reads
 * samples off disk. Everything else in packages/ui is host-agnostic.
 */

export interface SaveResult {
  ok: boolean;
  /** Where the file went, when the host can tell us. */
  path?: string;
  cancelled?: boolean;
  error?: string;
}

export interface PlatformBridge {
  name: 'web' | 'desktop';
  saveFile(suggestedName: string, bytes: Uint8Array, mimeType: string): Promise<SaveResult>;
  /** Bundled sample MP3s, by file name. */
  loadSample(fileName: string): Promise<ArrayBuffer>;
  listSamples(): Promise<{ file: string; label: string; note: string }[]>;
}

export const SAMPLE_CATALOG = [
  {
    file: 'saints-go-marching-in.mp3',
    label: 'When the Saints Go Marching In',
    note: 'Traditional / public domain — ジャズの代表的スタンダード。ソフトシンセによるピアノトリオ演奏',
  },
  {
    file: 'blues-in-f.mp3',
    label: 'Blues in F',
    note: '本リポジトリ用に書き下ろした 12 小節ジャズブルース（3コーラス）',
  },
];

/** Browser bridge: `<a download>` and `fetch('/samples/...')`. */
export const webBridge: PlatformBridge = {
  name: 'web',
  async saveFile(suggestedName, bytes, mimeType) {
    try {
      const view = new Uint8Array(bytes);
      const blob = new Blob([view.slice().buffer as ArrayBuffer], { type: mimeType });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = suggestedName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      // Revoke late: Safari needs the URL alive until the download starts.
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      return { ok: true, path: suggestedName };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  },
  async loadSample(fileName) {
    const res = await fetch(`/samples/${fileName}`);
    if (!res.ok) throw new Error(`サンプルを読み込めませんでした: ${fileName} (${res.status})`);
    return await res.arrayBuffer();
  },
  async listSamples() {
    return SAMPLE_CATALOG;
  },
};

/** Shape of the API the Electron preload script exposes. */
export interface DesktopApi {
  saveFile(
    suggestedName: string,
    data: Uint8Array,
    mimeType: string,
  ): Promise<{ ok: boolean; path?: string; cancelled?: boolean; error?: string }>;
  readSample(fileName: string): Promise<Uint8Array>;
  listSamples(): Promise<{ file: string; label: string; note: string }[]>;
}

declare global {
  interface Window {
    jazzMorph?: DesktopApi;
  }
}

export const desktopBridge: PlatformBridge = {
  name: 'desktop',
  async saveFile(suggestedName, bytes, mimeType) {
    const api = window.jazzMorph;
    if (!api) return { ok: false, error: 'デスクトップ API が利用できません' };
    return await api.saveFile(suggestedName, bytes, mimeType);
  },
  async loadSample(fileName) {
    const api = window.jazzMorph;
    if (!api) throw new Error('デスクトップ API が利用できません');
    const bytes = await api.readSample(fileName);
    const view = new Uint8Array(bytes);
    return view.slice().buffer as ArrayBuffer;
  },
  async listSamples() {
    const api = window.jazzMorph;
    if (!api) return SAMPLE_CATALOG;
    return await api.listSamples();
  },
};

export function detectBridge(): PlatformBridge {
  return typeof window !== 'undefined' && window.jazzMorph ? desktopBridge : webBridge;
}
