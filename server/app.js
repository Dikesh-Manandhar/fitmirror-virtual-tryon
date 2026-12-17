import path from 'node:path'
import fs from 'node:fs'
import express from 'express'
import cors from 'cors'
import dotenv from 'dotenv'
import { createDecartClient } from '@decartai/sdk'
import { performVirtualTryOn, formatGeminiError } from './geminiService.js'
import { runMirrorVideoGeneration } from './vtonDiffusionService.js'

dotenv.config()

export const apiApp = express()

apiApp.use(cors())
apiApp.use('/api', express.json({ limit: '25mb' }))

function unwrapGoogleImageUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl.trim())
    if (parsed.hostname.includes('google.') && parsed.searchParams.has('imgurl')) {
      return parsed.searchParams.get('imgurl')
    }
    return parsed.toString()
  } catch {
    return rawUrl.trim()
  }
}

apiApp.get('/api/project.zip', (_req, res) => {
  const zipPath = path.resolve(process.cwd(), '../fitmirror-virtual-tryon.zip')
  if (!fs.existsSync(zipPath)) {
    return res.status(404).json({ error: 'Archive not generated yet.' })
  }
  return res.download(zipPath, 'fitmirror-virtual-tryon.zip')
})

apiApp.get('/api/health', (_req, res) => {
  dotenv.config()
  const envKey = process.env.GEMINI_API_KEY
  const hasEnvKey = Boolean(envKey && envKey !== 'your_gemini_api_key_here')
  const envHf = process.env.HF_TOKEN
  const hasEnvHfToken = Boolean(envHf && envHf !== 'your_hf_token_here')
  const envDecart = process.env.DECART_API_KEY
  const hasEnvDecartKey = Boolean(envDecart && envDecart !== 'your_decart_api_key_here')
  res.json({ ok: true, hasEnvKey, hasEnvHfToken, hasEnvDecartKey })
})

// Mints a short-lived ephemeral Decart client token for browser WebRTC Live Neural Video VTON
apiApp.post('/api/decart-token', async (req, res) => {
  try {
    dotenv.config()
    const headerDecart = req.headers['x-decart-api-key']
    const decartKey =
      (headerDecart && String(headerDecart).trim()) || process.env.DECART_API_KEY

    if (!decartKey || decartKey === 'your_decart_api_key_here') {
      return res.status(401).json({
        error:
          'Missing Decart API Key. Add your key from platform.decart.ai in "Set Keys" to unlock real-time generative Live Neural Video.',
      })
    }

    const client = createDecartClient({ apiKey: decartKey })
    const tokenRes = await client.tokens.create({
      expiresIn: 300,
      allowedModels: ['lucy-vton-latest', 'lucy-vton-3.6', 'lucy-vton-3.5'],
    })

    return res.json({
      apiKey: tokenRes.apiKey,
      expiresAt: tokenRes.expiresAt,
    })
  } catch (err) {
    return res.status(err?.status || 500).json({
      error: err?.message || 'Failed to create Decart realtime session token.',
    })
  }
})

apiApp.post('/api/fetch-image', async (req, res) => {
  try {
    const { url } = req.body || {}
    if (!url || typeof url !== 'string') {
      return res.status(400).json({ error: 'Please provide an image URL.' })
    }

    if (url.startsWith('data:image/')) {
      return res.json({ dataUrl: url })
    }

    const targetUrl = unwrapGoogleImageUrl(url)
    const parsed = new URL(targetUrl)
    if (!['http:', 'https:'].includes(parsed.protocol)) {
      return res.status(400).json({ error: 'Only http:// and https:// image URLs are supported.' })
    }

    const response = await fetch(parsed.toString(), {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36',
        Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
      },
      redirect: 'follow',
    })

    if (!response.ok) {
      return res.status(400).json({
        error: `Could not download clothing image (HTTP ${response.status}). Tip: right-click the image on Google, choose "Copy Image", and press Cmd+V / Ctrl+V directly!`,
      })
    }

    const contentTypeHeader = response.headers.get('content-type') || ''
    const mimeType = contentTypeHeader.split(';')[0].trim()

    if (!mimeType.startsWith('image/')) {
      return res.status(400).json({
        error:
          'That link points to a webpage rather than an image file. Right-click the clothing photo on Google and click "Copy Image" or "Copy Image Address".',
      })
    }

    const arrayBuffer = await response.arrayBuffer()
    const base64 = Buffer.from(arrayBuffer).toString('base64')
    return res.json({
      dataUrl: `data:${mimeType};base64,${base64}`,
      mimeType,
    })
  } catch (err) {
    return res.status(400).json({
      error: err?.message || 'Failed to fetch image URL. Try "Copy Image" + Cmd/Ctrl+V instead.',
    })
  }
})

apiApp.post('/api/try-on', async (req, res) => {
  try {
    dotenv.config()
    const headerKey = req.headers['x-gemini-api-key']
    const apiKey = (headerKey && String(headerKey).trim()) || process.env.GEMINI_API_KEY
    const headerHf = req.headers['x-hf-token']
    const hfToken = (headerHf && String(headerHf).trim()) || process.env.HF_TOKEN || ''

    const {
      personImage,
      garmentImage,
      category = 'auto',
      customInstruction = '',
      model = 'neural-vton',
    } = req.body || {}

    if (!personImage || !garmentImage) {
      return res.status(400).json({
        error: 'Both a camera/person photo and a clothing image are required.',
      })
    }

    const result = await performVirtualTryOn({
      apiKey,
      hfToken,
      personImage,
      garmentImage,
      category,
      customInstruction,
      preferredModel: model,
    })

    return res.json(result)
  } catch (err) {
    const status = err?.statusCode || 500
    return res.status(status).json({
      error: formatGeminiError(err),
    })
  }
})

// Animates a fitted look into a realistic mirror-turn MP4 video via Wan 2.2 14B
apiApp.post('/api/animate-fit', async (req, res) => {
  try {
    dotenv.config()
    const headerHf = req.headers['x-hf-token']
    const hfToken = (headerHf && String(headerHf).trim()) || process.env.HF_TOKEN || ''
    const { fittedImage, garmentName = 'outfit' } = req.body || {}

    if (!fittedImage) {
      return res.status(400).json({ error: 'A fitted portrait image is required first.' })
    }

    const result = await runMirrorVideoGeneration({
      fittedImageDataUrl: fittedImage,
      garmentName,
      hfToken,
    })

    return res.json(result)
  } catch (err) {
    return res.status(500).json({
      error: err?.message || 'Could not generate mirror video.',
    })
  }
})
