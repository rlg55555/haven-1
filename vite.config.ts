import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

// `npm run build`        -> normal website in dist/ (for hosting and for the Android wrapper)
// `npm run build:single` -> one self-contained HTML file in dist-single/ (easy to share as a single page)
export default defineConfig(({ mode }) => ({
  base: './',
  plugins: mode === 'single' ? [viteSingleFile()] : [],
  build: {
    outDir: mode === 'single' ? 'dist-single' : 'dist',
    chunkSizeWarningLimit: 3000,
  },
}));
