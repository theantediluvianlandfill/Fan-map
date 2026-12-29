import { defineConfig } from 'vite';

export default defineConfig({
  base: '/fan-map/',
  build: {
    sourcemap: false,
  },
  server: {
    host: true,
    port: 5173,
  },
});
