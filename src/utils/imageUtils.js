const MAX_IMAGE_DIM = 1024

/**
 * Normalizes any browser-renderable image data URL (including PNG, WebP, SVG, or large JPEGs)
 * into a clean, resized PNG/JPEG base64 data URL accepted by Gemini API inlineData.
 */
export function normalizeImageDataUrl(srcDataUrl, outputMime = 'image/jpeg', quality = 0.88) {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.crossOrigin = 'anonymous'
    img.onload = () => {
      let { width, height } = img
      if (!width || !height) {
        width = 768
        height = 768
      }
      if (width > MAX_IMAGE_DIM || height > MAX_IMAGE_DIM) {
        const scale = MAX_IMAGE_DIM / Math.max(width, height)
        width = Math.round(width * scale)
        height = Math.round(height * scale)
      }

      const canvas = document.createElement('canvas')
      canvas.width = width
      canvas.height = height
      const ctx = canvas.getContext('2d')

      // Fill clean studio white backdrop if converting transparent garment PNG/SVG to JPEG
      if (outputMime === 'image/jpeg') {
        ctx.fillStyle = '#ffffff'
        ctx.fillRect(0, 0, width, height)
      }
      ctx.drawImage(img, 0, 0, width, height)
      resolve(canvas.toDataURL(outputMime, quality))
    }
    img.onerror = () => reject(new Error('Could not decode pasted image.'))
    img.src = srcDataUrl
  })
}

export function fileToNormalizedDataUrl(file, outputMime = 'image/png') {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = async () => {
      try {
        const normalized = await normalizeImageDataUrl(String(reader.result), outputMime)
        resolve(normalized)
      } catch (err) {
        reject(err)
      }
    }
    reader.onerror = () => reject(new Error('Failed to read image file.'))
    reader.readAsDataURL(file)
  })
}

export function extractImageUrlFromHtmlOrText(htmlString = '', textString = '') {
  // 1. Check <img src="..."> when dragging or copying directly from Google Images
  if (htmlString) {
    const doc = new DOMParser().parseFromString(htmlString, 'text/html')
    const img = doc.querySelector('img')
    if (img?.src) {
      return img.src.trim()
    }
  }

  // 2. Check plain text URL or data:image URI
  const trimmed = (textString || '').trim()
  if (
    trimmed.startsWith('http://') ||
    trimmed.startsWith('https://') ||
    trimmed.startsWith('data:image/')
  ) {
    return trimmed
  }
  return null
}
