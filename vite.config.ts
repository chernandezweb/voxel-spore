import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  server: {
    port: 5208,
    host: true,
  },
  build: {
    target: 'es2020',
    minify: 'esbuild',
  },
});
