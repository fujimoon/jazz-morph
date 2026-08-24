/**
 * Copies assets/samples into the places each app can actually serve from:
 *   - apps/web/public/samples   (fetched as /samples/<file>)
 *   - apps/desktop/resources/samples (read by the Electron main process)
 *
 * Run automatically by the apps' predev/prebuild scripts.
 */

import { cpSync, existsSync, mkdirSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const source = resolve(here, '../assets/samples');
const targets = [
  resolve(here, '../apps/web/public/samples'),
  resolve(here, '../apps/desktop/resources/samples'),
];

if (!existsSync(source)) {
  console.warn(`[sync-samples] ${source} がありません。'npm run sample' で生成してください。`);
  process.exit(0);
}

const files = readdirSync(source).filter((f) => /\.(mp3|wav|ogg)$/i.test(f));
if (files.length === 0) {
  console.warn("[sync-samples] サンプルが空です。'npm run sample' を実行してください。");
  process.exit(0);
}

for (const target of targets) {
  mkdirSync(target, { recursive: true });
  for (const file of files) {
    cpSync(join(source, file), join(target, file));
  }
  console.log(`[sync-samples] ${files.length} 件 -> ${target}`);
}
