import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// The canvas app. Built into dist/web, which the studio server serves (one origin for page, MCP and the canvas WebSocket).
export default defineConfig({
  root: 'web',
  plugins: [react()],
  build: { outDir: '../dist/web', emptyOutDir: true, chunkSizeWarningLimit: 4000 },
})
