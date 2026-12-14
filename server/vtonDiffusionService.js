import { Client } from '@gradio/client'

function dataUrlToBlob(dataUrl, fallbackMime = 'image/jpeg') {
  const match = /^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/.exec(dataUrl)
  const mime = match ? match[1] : fallbackMime
  const b64 = match ? match[2] : dataUrl
  const buf = Buffer.from(b64, 'base64')
  return new Blob([buf], { type: mime })
}

async function resolveGradioImageOutput(outputItem) {
  if (!outputItem) return null

  if (typeof outputItem === 'string') {
    if (outputItem.startsWith('data:image/')) return outputItem
    if (outputItem.startsWith('http://') || outputItem.startsWith('https://')) {
      const res = await fetch(outputItem)
      if (!res.ok) throw new Error(`Failed to fetch VTON output (${res.status})`)
      const mime = (res.headers.get('content-type') || 'image/png').split(';')[0].trim()
      const ab = await res.arrayBuffer()
      return `data:${mime};base64,${Buffer.from(ab).toString('base64')}`
    }
  }

  if (typeof outputItem === 'object' && outputItem.url) {
    const res = await fetch(outputItem.url)
    if (!res.ok) throw new Error(`Failed to download synthesized try-on image (${res.status})`)
    const mime = (res.headers.get('content-type') || 'image/png').split(';')[0].trim()
    const ab = await res.arrayBuffer()
    return `data:${mime};base64,${Buffer.from(ab).toString('base64')}`
  }

  return null
}

function connectSpace(spaceId, hfToken) {
  const opts = hfToken ? { token: hfToken, hf_token: hfToken } : undefined
  return Client.connect(spaceId, opts)
}

function mapCategoryToLeffa(category = 'auto') {
  if (category === 'bottom') return 'lower_body'
  if (category === 'full_outfit') return 'dresses'
  return 'upper_body'
}

async function tryLeffaSpace(personBlob, garmentBlob, category, hfToken) {
  const client = await connectSpace('franciszzj/Leffa', hfToken)
  const vtGarmentType = mapCategoryToLeffa(category)
  const result = await client.predict('/leffa_predict_vt', {
    src_image_path: personBlob,
    ref_image_path: garmentBlob,
    ref_acceleration: false,
    step: 28,
    scale: 2.5,
    seed: 42,
    vt_model_type: vtGarmentType === 'upper_body' ? 'viton_hd' : 'dress_code',
    vt_garment_type: vtGarmentType,
    vt_repaint: false,
  })

  const imgDataUrl = await resolveGradioImageOutput(result?.data?.[0])
  if (!imgDataUrl) throw new Error('Leffa returned empty image output.')
  return { resultDataUrl: imgDataUrl, engineName: 'Leffa VITON-HD Diffusion' }
}

async function tryIdmVtonSpace(spaceId, personBlob, garmentBlob, garmentDescription, hfToken) {
  const client = await connectSpace(spaceId, hfToken)
  const result = await client.predict('/tryon', {
    dict: {
      background: personBlob,
      layers: [],
      composite: null,
    },
    garm_img: garmentBlob,
    garment_des: garmentDescription || 'stylish realistic garment',
    is_checked: true,
    // Person frame is already pre-cropped to exact 768x1024 (3:4); disabling auto-crop prevents neck/face squishing!
    is_checked_crop: false,
    denoise_steps: 28,
    seed: 42,
  })

  const imgDataUrl = await resolveGradioImageOutput(result?.data?.[0])
  if (!imgDataUrl) throw new Error(`${spaceId} returned empty image output.`)
  return { resultDataUrl: imgDataUrl, engineName: `IDM-VTON Diffusion (${spaceId})` }
}

function withTimeout(promise, ms, label) {
  return Promise.race([
    promise,
    new Promise((_, reject) =>
      setTimeout(() => reject(new Error(`${label} timed out after ${Math.round(ms / 1000)}s`)), ms),
    ),
  ])
}

export async function runNeuralDiffusionTryOn({
  personDataUrl,
  garmentDataUrl,
  garmentDescription = 'high quality clothing item',
  category = 'auto',
  hfToken = '',
}) {
  const personBlob = dataUrlToBlob(personDataUrl)
  const garmentBlob = dataUrlToBlob(garmentDataUrl)

  // Leffa VITON-HD produces dramatically sharper textures, collar fit, and natural neck width
  const providers = [
    () =>
      withTimeout(
        tryLeffaSpace(personBlob, garmentBlob, category, hfToken),
        95000,
        'Leffa VITON-HD',
      ),
    () =>
      withTimeout(
        tryIdmVtonSpace('Nymbo/Virtual-Try-On', personBlob, garmentBlob, garmentDescription, hfToken),
        95000,
        'Nymbo/IDM-VTON',
      ),
    () =>
      withTimeout(
        tryIdmVtonSpace('yisol/IDM-VTON', personBlob, garmentBlob, garmentDescription, hfToken),
        95000,
        'yisol/IDM-VTON',
      ),
  ]

  let zeroGpuExhausted = false
  let lastErr = null

  for (const runProvider of providers) {
    try {
      return await runProvider()
    } catch (err) {
      lastErr = err
      const msg = String(err?.message || '')
      if (msg.includes('ZeroGPU quota') || msg.includes('exceeded your GPU quota')) {
        zeroGpuExhausted = true
        break
      }
    }
  }

  if (zeroGpuExhausted && !hfToken) {
    throw new Error(
      'Anonymous Hugging Face ZeroGPU daily limit reached. Click "Set API Keys" in the top bar and paste a free Hugging Face Read token (https://huggingface.co/settings/tokens, free with no credit card) to unlock 5x more daily GPU try-ons.',
    )
  }

  throw lastErr || new Error('All neural virtual try-on GPU workers are currently busy.')
}
