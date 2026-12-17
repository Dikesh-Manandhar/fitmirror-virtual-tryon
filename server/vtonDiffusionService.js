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

async function connectSpace(spaceId, hfToken) {
  const opts = hfToken ? { token: hfToken, hf_token: hfToken } : undefined
  try {
    return await Client.connect(spaceId, opts)
  } catch (err) {
    const msg = String(err?.message || err || '')
    if (hfToken && /metadata|unauthorized|401|403|token/i.test(msg)) {
      return await Client.connect(spaceId)
    }
    if (/space metadata could not be loaded/i.test(msg)) {
      throw new Error(
        `Hugging Face Space "${spaceId}" metadata could not be loaded right now (Space may be sleeping or rate-limited). Please try again in a moment.`
      )
    }
    throw err
  }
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
      'Anonymous Hugging Face ZeroGPU daily limit reached. Click "Set Keys" in the top bar and paste a free Hugging Face Read token (https://huggingface.co/settings/tokens, free with no credit card) to unlock 5x more daily GPU try-ons.',
    )
  }

  throw lastErr || new Error('All neural virtual try-on GPU workers are currently busy.')
}

async function resolveGradioVideoOutput(outputItem) {
  const url =
    typeof outputItem === 'string'
      ? outputItem
      : outputItem && typeof outputItem === 'object'
        ? outputItem.url
        : null

  if (!url) return null
  if (url.startsWith('data:video/')) return url

  const res = await fetch(url)
  if (!res.ok) throw new Error(`Failed to fetch generated mirror video (${res.status})`)
  const mime = (res.headers.get('content-type') || 'video/mp4').split(';')[0].trim()
  const ab = await res.arrayBuffer()
  return `data:${mime};base64,${Buffer.from(ab).toString('base64')}`
}

async function tryWanUpsamplerVideo(imageBlob, promptText, hfToken) {
  const client = await connectSpace('Upsampler/wan-2-2-14b-image-to-video', hfToken)
  const result = await client.predict('/generate_video', {
    input_image: imageBlob,
    prompt: promptText,
    steps: 4,
    duration_seconds: 2.5,
    guidance_scale: 1,
    guidance_scale_2: 1,
    seed: 42,
    randomize_seed: false,
  })

  const videoDataUrl = await resolveGradioVideoOutput(result?.data?.[0])
  if (!videoDataUrl) throw new Error('Wan 2.2 Upsampler returned empty video output.')
  return { videoDataUrl, engineName: 'Wan 2.2 14B Video Diffusion' }
}

async function tryWanAstLightningVideo(imageBlob, promptText, hfToken) {
  const client = await connectSpace('AST-1320/Wan-2.2-14B-Image-to-Video-Lightning', hfToken)
  const result = await client.predict('/generate_video', {
    input_image: imageBlob,
    prompt: promptText,
    steps: 4,
    duration_seconds: 2.5,
    guidance_scale: 1,
    guidance_scale_2: 1,
    seed: 42,
    randomize_seed: false,
  })

  const videoDataUrl = await resolveGradioVideoOutput(result?.data?.[0])
  if (!videoDataUrl) throw new Error('Wan 2.2 Lightning returned empty video output.')
  return { videoDataUrl, engineName: 'Wan 2.2 14B Lightning Video' }
}

/**
 * Animates a fitted try-on portrait into a realistic 3.5s mirror-turn video using Wan 2.2 14B.
 */
export async function runMirrorVideoGeneration({
  fittedImageDataUrl,
  garmentName = 'outfit',
  hfToken = '',
}) {
  const imageBlob = dataUrlToBlob(fittedImageDataUrl, 'image/png')
  const promptText = `The person stands in front of a fitting room mirror wearing the ${garmentName}, gently turning their upper body slightly left and back to center to inspect the fit, natural breathing, crisp fabric folds, steady camera, photorealistic video.`

  const providers = [
    () => withTimeout(tryWanAstLightningVideo(imageBlob, promptText, hfToken), 110000, 'Wan 2.2 Lightning'),
    () => withTimeout(tryWanUpsamplerVideo(imageBlob, promptText, hfToken), 110000, 'Wan 2.2 Video'),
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
        // Continue to next Space in case it requests fewer ZeroGPU seconds
      }
    }
  }

  if (zeroGpuExhausted && !hfToken) {
    throw new Error(
      'Anonymous Hugging Face ZeroGPU limit reached. Add your free Hugging Face Read token in "Set Keys" to generate mirror videos.',
    )
  }

  throw lastErr || new Error('Mirror video generation failed. Please try again.')
}
