import path from 'node:path';
import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

export default defineConfig({
  server: {
    // Port 3000 is often taken by WSL or Docker on Windows, which can silently grab localhost:3000.
    // Fail loudly instead of sharing a port. Use `npm run dev -- --host` to open it to the network.
    port: 5173,
    strictPort: true,
  },
  plugins: [react()],
  // Exposes GEMINI_API_KEY from .env.local to the browser as import.meta.env.GEMINI_API_KEY.
  // Anything with these prefixes ends up in the built JavaScript, so only use this for local runs.
  envPrefix: ['VITE_', 'GEMINI_'],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, 'src'),
    },
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
});
