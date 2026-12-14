import { GoogleGenAI } from '@google/genai'
import { runNeuralDiffusionTryOn } from './vtonDiffusionService.js'

const DEFAULT_IMAGE_MODELS = [
  'gemini-nano-banana-3',
  'gemini-nano-banana-2.1',
  'gemini-3.1-flash-lite-image',
  'gemini-3.1-flash-image',
]

const DEFAULT_VISION_MODELS = [
  'gemini-3.5-flash-lite',
  'gemini-3.6-flash',
  'gemini-3.8-flash',
]

const discoveredModelsCache = new Map()

async function getDiscoveredModels(ai, apiKey) {
  const cached = discoveredModelsCache.get(apiKey)
  if (cached && Date.now() - cached.ts < 10 * 60 * 1000) {
    return cached
  }

  const imageModels = []
  const visionModels = []

  try {
    const pager = await ai.models.list()
    for await (const m of pager) {
      const rawName = String(m?.name || '').replace(/^models\//, '')
      if (!rawName) continue

      const actions = m?.supportedActions || m?.supportedGenerationMethods || []
      if (Array.isArray(actions) && actions.length > 0 && !actions.includes('generateContent')) {
        continue
      }

      const lower = rawName.toLowerCase()
      if (
        lower.includes('embedding') ||
        lower.includes('tts') ||
        lower.includes('audio') ||
        lower.includes('veo') ||
        lower.includes('imagen') ||
        lower.includes('aqa') ||
        lower.startsWith('gemini-1.') ||
        lower.startsWith('gemini-2.')
      ) {
        continue
      }

      if (lower.includes('image') || lower.includes('banana')) {
        imageModels.push(rawName)
      } else if (lower.includes('flash')) {
        visionModels.push(rawName)
      }
    }
  } catch {
    // Rely on defaults if list() is unavailable
  }

  visionModels.sort((a, b) => {
    const aLite = a.includes('lite') ? 0 : 1
    const bLite = b.includes('lite') ? 0 : 1
    if (aLite !== bLite) return aLite - bLite
    return b.localeCompare(a)
  })

  const entry = { ts: Date.now(), imageModels, visionModels }
  discoveredModelsCache.set(apiKey, entry)
  return entry
}

function uniqueModels(list) {
  return Array.from(new Set(list.filter(Boolean)))
}

function stripDataUrlPrefix(input, fallbackMime = 'image/jpeg') {
  if (!input) {
    throw new Error('Missing image payload')
  }
  const match = /^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/.exec(input)
  if (match) {
    return { mimeType: match[1], data: match[2] }
  }
  return { mimeType: fallbackMime, data: input }
}

export function formatGeminiError(err) {
  const raw = String(err?.message || err || 'Unknown Virtual Try-On error')

  if (raw.includes('API_KEY_INVALID') || raw.includes('API key not valid')) {
    return 'Invalid Gemini API key. Double-check the key in "API Key Ready" at the top right.'
  }

  if (raw.includes('limit: 0') && raw.includes('FreeTier')) {
    return 'Google AI Studio Free Tier has limit: 0 for native image-generation models. Switch the top dropdown to "Gemini + Neural VTON Diffusion (Free & Realistic)" or link billing in AI Studio.'
  }

  if (raw.includes('RESOURCE_EXHAUSTED') || raw.includes('"code":429')) {
    const retryMatch = /retry in ([0-9a-zA-Z.]+)/i.exec(raw)
    return `Gemini API rate limit reached${retryMatch ? ` (retry in ${retryMatch[1]})` : ''}.`
  }

  if (raw.trim().startsWith('{')) {
    try {
      const parsed = JSON.parse(raw)
      if (parsed?.error?.message) {
        return parsed.error.message.split('\n')[0]
      }
    } catch {
      // ignore
    }
  }

  return raw.length > 260 ? `${raw.slice(0, 260)}...` : raw
}

function buildTryOnPrompt(category = 'auto', customInstruction = '') {
  const garmentHint =
    category === 'outerwear'
      ? 'Layer or fit the jacket/coat from the second image onto the person in the first image.'
      : category === 'full_outfit'
        ? 'Replace the outfit worn by the person in the first image with the full outfit shown in the second image.'
        : category === 'bottom'
          ? 'Fit the pants/skirt/bottom garment from the second image onto the person in the first image.'
          : 'Take the clothing item shown in the second image and realistically dress the person from the first image in it.'

  const extra = customInstruction?.trim()
    ? `\nAdditional styling request: ${customInstruction.trim()}`
    : ''

  return [
    'Perform a photorealistic virtual fashion try-on:',
    '- Image 1 is the live camera photo of the person.',
    '- Image 2 is the reference clothing item to try on.',
    `- ${garmentHint}`,
    '- Preserve the person’s exact face, identity, hair, skin tone, body proportions, camera framing, background, and room lighting from Image 1.',
    '- Preserve the exact color, fabric texture, graphics/logos, collar, sleeves, and cut of the garment from Image 2, naturally draping and creasing it to match the person’s pose.',
    extra,
    'Return the edited try-on photo along with one brief, upbeat 1-sentence stylist fit note.',
  ]
    .filter(Boolean)
    .join('\n')
}

/**
 * Uses Gemini 3.5+ Flash multimodal vision to analyze the clothing fabric/details,
 * check whether the user's upper body/shoulders are visible in frame, and write a stylist note.
 */
async function analyzeWithGeminiVision({
  ai,
  discoveredVisionModels = [],
  personPart,
  garmentPart,
  category,
  customInstruction,
}) {
  const analysisPrompt = `You are a fashion stylist & virtual try-on pre-processor.
Inspect Image 1 (person photo) and Image 2 (clothing garment, user category: "${category}").
${customInstruction ? `Extra styling note: "${customInstruction}".` : ''}

Return ONLY valid JSON:
{
  "torsoVisible": boolean,
  "framingTip": string | null,
  "garmentDescription": string,
  "detectedCategory": "top" | "outerwear" | "bottom" | "full_outfit",
  "stylistNote": string
}

Rules:
- "torsoVisible": true if the person's shoulders and at least part of their chest/torso are visible in Image 1; false if only their forehead/eyes/face are visible with their torso cut off below the frame.
- "framingTip": if torsoVisible is false, write a short tip like "Step back or tilt your camera down slightly so your shoulders and chest are visible for a realistic try-on!" Otherwise null.
- "garmentDescription": a crisp, accurate 8-15 word description of Image 2 (color, fabric, style, collar/zipper/details) to condition a diffusion try-on model.
- "stylistNote": one upbeat, tailored sentence about how this garment pairs with the person's look.`

  const candidateQueue = uniqueModels([...DEFAULT_VISION_MODELS, ...discoveredVisionModels])

  for (let i = 0; i < candidateQueue.length; i++) {
    const visionModel = candidateQueue[i]
    try {
      const response = await ai.models.generateContent({
        model: visionModel,
        contents: [
          {
            role: 'user',
            parts: [
              { inlineData: personPart },
              { inlineData: garmentPart },
              { text: analysisPrompt },
            ],
          },
        ],
        config: {
          responseMimeType: 'application/json',
        },
      })

      const rawText =
        response?.text || response?.candidates?.[0]?.content?.parts?.[0]?.text || '{}'
      const cleaned = rawText.replace(/^```json\s*/i, '').replace(/```\s*$/i, '').trim()
      const parsed = JSON.parse(cleaned)
      return {
        visionModel,
        torsoVisible: parsed.torsoVisible !== false,
        framingTip: parsed.torsoVisible === false ? parsed.framingTip : null,
        garmentDescription: parsed.garmentDescription || 'stylish realistic garment',
        detectedCategory: parsed.detectedCategory || category,
        stylistNote:
          parsed.stylistNote?.replace(/\u2014/g, ',') ||
          'Photorealistic virtual try-on complete, tailored to your pose and lighting.',
      }
    } catch (err) {
      const suggestedMatch = /models\/([a-zA-Z0-9._-]+)/.exec(String(err?.message || ''))
      if (suggestedMatch?.[1] && !candidateQueue.includes(suggestedMatch[1])) {
        candidateQueue.push(suggestedMatch[1])
      }
    }
  }

  return {
    visionModel: 'gemini-3.5-flash-lite',
    torsoVisible: true,
    framingTip: null,
    garmentDescription: customInstruction?.trim() || 'realistic studio garment',
    detectedCategory: category,
    stylistNote: 'Photorealistic virtual try-on complete, tailored to your pose and lighting.',
  }
}

async function runGeminiPlusNeuralDiffusion({
  ai,
  hfToken = '',
  discoveredVisionModels,
  personImage,
  garmentImage,
  personPart,
  garmentPart,
  category,
  customInstruction,
}) {
  // 1. Run Gemini multimodal vision to understand garment fabric, category & camera framing
  const analysis = await analyzeWithGeminiVision({
    ai,
    discoveredVisionModels,
    personPart,
    garmentPart,
    category,
    customInstruction,
  })

  // Guardrail: Don't burn expensive VTON GPU quota if the user's shoulders/torso aren't in frame yet!
  if (!analysis.torsoVisible) {
    const framingErr = new Error(
      analysis.framingTip ||
        'Your shoulders and chest are not visible in the camera frame yet! Step back slightly or tilt your webcam down so your upper torso is inside the mirror guide, then click "Try On Current Frame".',
    )
    framingErr.statusCode = 400
    throw framingErr
  }

  // 2. Run true Neural Diffusion Virtual Try-On (IDM-VTON / Leffa / Miragic) so the cloth realistically drapes on the body
  const effectiveCategory = category === 'auto' ? analysis.detectedCategory : category
  const description = [analysis.garmentDescription, customInstruction?.trim()]
    .filter(Boolean)
    .join(', ')

  const diffusion = await runNeuralDiffusionTryOn({
    personDataUrl: personImage,
    garmentDataUrl: garmentImage,
    garmentDescription: description,
    category: effectiveCategory,
    hfToken,
  })

  return {
    mode: 'neural_vton',
    resultDataUrl: diffusion.resultDataUrl,
    stylistNote: analysis.stylistNote,
    framingTip: analysis.framingTip,
    modelUsed: `${analysis.visionModel} + ${diffusion.engineName}`,
  }
}

export async function performVirtualTryOn({
  apiKey,
  hfToken = '',
  personImage,
  garmentImage,
  category = 'auto',
  customInstruction = '',
  preferredModel = 'neural-vton',
}) {
  if (!apiKey || apiKey === 'your_gemini_api_key_here') {
    const err = new Error(
      'Missing Gemini API Key. Click "Set Gemini API Key" in the top right or set GEMINI_API_KEY in .env.',
    )
    err.statusCode = 401
    throw err
  }

  const personPart = stripDataUrlPrefix(personImage)
  const garmentPart = stripDataUrlPrefix(garmentImage)
  const ai = new GoogleGenAI({ apiKey })

  const discovered = await getDiscoveredModels(ai, apiKey)

  // Default fast realistic path: Gemini Vision analysis + Neural VTON Diffusion (works 100% on Free Tier!)
  if (preferredModel === 'neural-vton') {
    return await runGeminiPlusNeuralDiffusion({
      ai,
      hfToken,
      discoveredVisionModels: discovered.visionModels,
      personImage,
      garmentImage,
      personPart,
      garmentPart,
      category,
      customInstruction,
    })
  }

  const promptText = buildTryOnPrompt(category, customInstruction)

  const orderedImageModels = uniqueModels([
    preferredModel !== 'auto' ? preferredModel : null,
    ...DEFAULT_IMAGE_MODELS,
    ...discovered.imageModels,
  ])

  let lastError = null
  let hitQuotaOrUnavailable = false

  for (const modelName of orderedImageModels) {
    try {
      const response = await ai.models.generateContent({
        model: modelName,
        contents: [
          {
            role: 'user',
            parts: [
              { inlineData: personPart },
              { inlineData: garmentPart },
              { text: promptText },
            ],
          },
        ],
        config: {
          responseModalities: ['TEXT', 'IMAGE'],
        },
      })

      let generatedImagePart = null
      const textParts = []

      for (const candidate of response?.candidates || []) {
        for (const part of candidate?.content?.parts || []) {
          if (part.inlineData?.data) {
            generatedImagePart = part.inlineData
          } else if (part.text) {
            textParts.push(part.text.trim())
          }
        }
      }

      if (!generatedImagePart) {
        const blockReason =
          response?.promptFeedback?.blockReason ||
          response?.candidates?.[0]?.finishReason ||
          'No image returned'
        throw new Error(`Model ${modelName} returned no image (${blockReason}).`)
      }

      const outMime = generatedImagePart.mimeType || 'image/png'
      return {
        mode: 'generative_image',
        resultDataUrl: `data:${outMime};base64,${generatedImagePart.data}`,
        stylistNote:
          textParts.join(' ').replace(/\u2014/g, ',').trim() ||
          'Virtual try-on complete, tailored to your live pose and lighting.',
        modelUsed: modelName,
      }
    } catch (err) {
      lastError = err
      const msg = String(err?.message || '')

      if (msg.includes('API_KEY_INVALID') || msg.includes('API key not valid')) {
        const authErr = new Error(formatGeminiError(err))
        authErr.statusCode = 401
        throw authErr
      }

      const canFallback =
        msg.includes('429') ||
        msg.includes('RESOURCE_EXHAUSTED') ||
        msg.includes('limit: 0') ||
        msg.includes('404') ||
        msg.includes('NOT_FOUND') ||
        msg.includes('not found') ||
        msg.includes('no longer available') ||
        msg.includes('not supported')

      if (canFallback) {
        hitQuotaOrUnavailable = true
        continue
      }
      break
    }
  }

  // Fallback on Free Tier -> Real Neural Diffusion VTON (never a 2D sticker overlay!)
  if (hitQuotaOrUnavailable) {
    return await runGeminiPlusNeuralDiffusion({
      ai,
      hfToken,
      discoveredVisionModels: discovered.visionModels,
      personImage,
      garmentImage,
      personPart,
      garmentPart,
      category,
      customInstruction,
    })
  }

  const finalErr = new Error(formatGeminiError(lastError))
  finalErr.statusCode = lastError?.status || 500
  throw finalErr
}
