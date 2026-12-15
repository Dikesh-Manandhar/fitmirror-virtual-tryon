import path from 'node:path'
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import express from 'express'
import { apiApp } from './app.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const distDir = path.resolve(__dirname, '../dist')
const indexHtmlPath = path.join(distDir, 'index.html')

const server = express()

// 1. Mount /api routes
server.use(apiApp)

// 2. Serve built React/Vite frontend in production (Render, Cloud Run, Railway, etc.)
if (fs.existsSync(distDir)) {
  server.use(express.static(distDir, { maxAge: '1d' }))
  server.use((req, res, next) => {
    if (req.method === 'GET' && !req.path.startsWith('/api/') && fs.existsSync(indexHtmlPath)) {
      return res.sendFile(indexHtmlPath)
    }
    return next()
  })
}

const PORT = Number(process.env.PORT) || 8787
const HOST = process.env.HOST || '0.0.0.0'

server.listen(PORT, HOST, () => {
  console.log(`FitMirror production server running at http://${HOST}:${PORT}`)
})
