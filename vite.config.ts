import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  server: {
    host: 'localhost',
  },
  build: {
    target: 'es2022',
    sourcemap: true,
  },
});
