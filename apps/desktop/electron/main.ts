/**
 * Electron main process (compiled to CommonJS — see tsconfig.electron.json).
 *
 * Owns the two things the renderer cannot do for itself: writing exported files
 * through a real save dialog, and reading the bundled sample MP3s off disk.
 */

import { existsSync, mkdirSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { BrowserWindow, app, dialog, ipcMain, shell } from 'electron';

const DEV_URL = process.env.VITE_DEV_SERVER_URL;

const SAMPLE_CATALOG = [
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

/** Packaged builds read from resources/; dev builds read the repo's assets. */
function samplesDir(): string {
  if (app.isPackaged) return join(process.resourcesPath, 'samples');
  const local = resolve(__dirname, '../resources/samples');
  if (existsSync(local)) return local;
  return resolve(__dirname, '../../../assets/samples');
}

let lastSaveDir: string | null = null;

function createWindow(): void {
  const win = new BrowserWindow({
    width: 1480,
    height: 960,
    minWidth: 1040,
    minHeight: 700,
    backgroundColor: '#0d0f13',
    title: 'Jazz Morph',
    webPreferences: {
      preload: join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  // Keep navigation inside the app; anything else goes to the real browser.
  win.webContents.setWindowOpenHandler(({ url }) => {
    void shell.openExternal(url);
    return { action: 'deny' };
  });

  if (DEV_URL) {
    void win.loadURL(DEV_URL);
  } else {
    void win.loadFile(join(__dirname, '../dist/index.html'));
  }
}

function mimeFilters(mimeType: string, name: string): Electron.FileFilter[] {
  const ext = name.split('.').pop() ?? '*';
  const named: Record<string, string> = {
    'audio/mpeg': 'MP3 音声',
    'audio/wav': 'WAV 音声',
    'application/pdf': 'PDF 楽譜',
    'application/json': 'JSON',
  };
  return [
    { name: named[mimeType] ?? 'ファイル', extensions: [ext] },
    { name: 'すべて', extensions: ['*'] },
  ];
}

ipcMain.handle(
  'jazz:save-file',
  async (
    _event,
    suggestedName: string,
    data: Uint8Array,
    mimeType: string,
  ): Promise<{ ok: boolean; path?: string; cancelled?: boolean; error?: string }> => {
    try {
      const defaultDir = lastSaveDir ?? app.getPath('music');
      const result = await dialog.showSaveDialog({
        title: '書き出し先',
        defaultPath: join(defaultDir, suggestedName),
        filters: mimeFilters(mimeType, suggestedName),
      });
      if (result.canceled || !result.filePath) return { ok: false, cancelled: true };
      mkdirSync(dirname(result.filePath), { recursive: true });
      await writeFile(result.filePath, Buffer.from(data));
      lastSaveDir = dirname(result.filePath);
      return { ok: true, path: result.filePath };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  },
);

ipcMain.handle('jazz:read-sample', async (_event, fileName: string): Promise<Uint8Array> => {
  // Never let a renderer-supplied name escape the samples directory.
  const safe = String(fileName).replace(/[/\\]/g, '');
  const buffer = await readFile(join(samplesDir(), safe));
  return new Uint8Array(buffer);
});

ipcMain.handle('jazz:list-samples', async () => {
  const dir = samplesDir();
  return SAMPLE_CATALOG.filter((s) => existsSync(join(dir, s.file)));
});

void app.whenReady().then(() => {
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
