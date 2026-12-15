import { defineConfig } from 'vite';

export default defineConfig({
  base: '/watch/',
  server: {
    // `npm run dev` here, with the server running on 8080.
    proxy: { '/api': 'http://localhost:8080', '/media': 'http://localhost:8080' },
  },
});
