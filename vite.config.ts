import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  base: './',
  plugins: [react()],
  worker: {
    format: 'es',
  },
  optimizeDeps: {
    include: ['three', 'mp4-muxer', 'fast-png', 'lucide-react'],
  },
});
