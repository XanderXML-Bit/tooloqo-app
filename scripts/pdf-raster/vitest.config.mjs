import { resolve } from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [react()],
  resolve: { alias: { '@': resolve('src') } },
  test: {
    environment: 'jsdom',
    setupFiles: ['scripts/pdf-raster/canvas.mjs'],
    include: ['scripts/pdf-raster/downloads.test.jsx'],
    fileParallelism: false,
    maxWorkers: 1,
    testTimeout: 30000,
  },
});
