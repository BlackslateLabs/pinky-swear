import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// The dashboard imports ../deployments/base-sepolia.json at build time,
// so the dev server must be allowed to read one level up.
export default defineConfig({
  plugins: [react()],
  server: { port: 5188, fs: { allow: ['..'] } },
  preview: { port: 5189 },
})
