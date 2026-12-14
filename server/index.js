import { apiApp } from './app.js'

const PORT = Number(process.env.PORT) || 8787
const HOST = '127.0.0.1'

apiApp.listen(PORT, HOST, () => {
  console.log(`✨ FitMirror standalone Gemini API server running at http://${HOST}:${PORT}`)
})
