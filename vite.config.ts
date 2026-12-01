import path from 'node:path';
import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

export default defineConfig({
  server: {
    // Port 3000 is often taken by WSL or Docker on Windows, which can silently grab localhost:3000.
    // Fail loudly instead of sharing a port. Use `npm run dev:web -- --host` to open it to the network.
    port: 5173,
    strictPort: true,
    // In development the API runs as a separate server (npm run dev:server).
    proxy: { '/api': 'http://localhost:8080' },
  },
  build: {
    outDir: 'dist/client',
    emptyOutDir: true,
  },
  plugins: [react()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, 'src'),
    },
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts', 'server/**/*.test.ts'],
  },
});
