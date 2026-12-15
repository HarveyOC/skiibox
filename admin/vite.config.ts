import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    // `npm run dev` here, with the server running on 8080.
    proxy: { '/api': 'http://localhost:8080', '/media': 'http://localhost:8080' },
  },
});
