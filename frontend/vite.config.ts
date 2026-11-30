import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  css: {
    postcss: './postcss.config.js',
  },
  server: {
    proxy: {
      '/api': 'http://localhost:5000',
      // Local-disk uploads in development (production uses S3 or inline data).
      '/uploads': 'http://localhost:5000',
    },
  },
})
