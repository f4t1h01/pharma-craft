import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  // read VITE_* vars from the repo-root .env
  envDir: '../../',
  server: { port: 5174 },
});
