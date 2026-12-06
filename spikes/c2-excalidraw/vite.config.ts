import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// Reuses ../c-canvas/src (spec, ELK layout, icons). dedupe: one React even though those files sit next to c-canvas/node_modules.
export default defineConfig({
  plugins: [react()],
  resolve: { dedupe: ['react', 'react-dom'] },
  server: { fs: { allow: ['..'] } },
})
