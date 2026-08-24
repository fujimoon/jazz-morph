/**
 * The only surface the renderer sees. Mirrors `DesktopApi` in
 * packages/ui/src/platform.ts — keep the two in step.
 */

import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('jazzMorph', {
  saveFile: (suggestedName: string, data: Uint8Array, mimeType: string) =>
    ipcRenderer.invoke('jazz:save-file', suggestedName, data, mimeType),
  readSample: (fileName: string) => ipcRenderer.invoke('jazz:read-sample', fileName),
  listSamples: () => ipcRenderer.invoke('jazz:list-samples'),
});
