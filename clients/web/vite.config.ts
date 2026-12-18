import { defineConfig } from 'vite';

export default defineConfig({
  base: '/watch/',
  build: {
    // LG webOS TVs run older Chromium builds.
    target: 'es2019',
    rollupOptions: { input: { main: 'index.html', tv: 'tv.html', remote: 'remote.html' } },
  },
  server: {
    // `npm run dev` here, with the server running on 8080.
    proxy: { '/api': 'http://localhost:8080', '/media': 'http://localhost:8080' },
  },
});
