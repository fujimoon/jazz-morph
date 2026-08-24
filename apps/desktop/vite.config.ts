import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  // Electron loads the build from the filesystem, so assets need relative URLs.
  base: './',
  server: {
    port: 5174,
    strictPort: true,
    host: '127.0.0.1',
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    target: 'chrome122',
  },
  optimizeDeps: {
    // Workspace packages are consumed as source and must not be pre-bundled.
    exclude: ['@jazz-morph/core', '@jazz-morph/ui'],
  },
});
