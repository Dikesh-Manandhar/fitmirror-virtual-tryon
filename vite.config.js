import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { apiApp } from './server/app.js'

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    {
      name: 'fitmirror-gemini-api-middleware',
      configureServer(server) {
        server.middlewares.use(apiApp)
      },
    },
  ],
  server: {
    port: 5173,
  },
})
