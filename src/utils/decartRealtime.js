import { createDecartClient, models } from '@decartai/sdk'

export function buildDecartVtonPrompt(garmentName = 'selected garment', category = 'auto', customInstruction = '') {
  const catText =
    category === 'outerwear'
      ? 'outerwear jacket'
      : category === 'bottom'
        ? 'lower garment'
        : category === 'full_outfit'
          ? 'full outfit'
          : 'garment'

  const base = `Person wearing the ${garmentName} (${catText}) shown in the reference image, natural realistic fabric drape, true body proportions, matching room lighting.`
  return customInstruction?.trim() ? `${base} ${customInstruction.trim()}` : base
}

export async function connectDecartLiveVton({
  localStream,
  decartApiKey,
  garmentDataUrl,
  garmentName,
  category,
  customInstruction,
  mirrored,
  onRemoteStream,
  onConnectionChange,
  onError,
}) {
  const headers = { 'Content-Type': 'application/json' }
  if (decartApiKey?.trim()) {
    headers['x-decart-api-key'] = decartApiKey.trim()
  }

  const tokenRes = await fetch('/api/decart-token', {
    method: 'POST',
    headers,
  })

  const rawBody = await tokenRes.text()
  let tokenPayload = null
  try {
    tokenPayload = JSON.parse(rawBody)
  } catch {
    throw new Error(`Decart token endpoint error (HTTP ${tokenRes.status})`)
  }

  if (!tokenRes.ok || !tokenPayload?.apiKey) {
    throw new Error(tokenPayload?.error || 'Could not initialize Decart realtime session.')
  }

  const client = createDecartClient({
    apiKey: tokenPayload.apiKey,
  })

  const model = models.realtime('lucy-vton-latest')
  const promptText = buildDecartVtonPrompt(garmentName, category, customInstruction)

  const realtimeClient = await client.realtime.connect(localStream, {
    model,
    mirror: mirrored ? true : false,
    onRemoteStream: (stream) => {
      onRemoteStream?.(stream)
    },
    onConnectionChange: (state) => {
      onConnectionChange?.(state)
    },
    initialState: {
      prompt: {
        text: promptText,
        enhance: true,
      },
      image: garmentDataUrl,
    },
  })

  if (onError) {
    realtimeClient.on('error', (err) => {
      onError(err?.message || 'Decart realtime video stream interrupted.')
    })
  }

  return realtimeClient
}
