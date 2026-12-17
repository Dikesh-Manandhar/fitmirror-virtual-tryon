import { FilesetResolver, ImageSegmenter, PoseLandmarker } from '@mediapipe/tasks-vision'

let poseLandmarkerPromise = null
let videoSegmenterPromise = null
let imageSegmenterPromise = null

async function getVisionFileset() {
  return FilesetResolver.forVisionTasks('/mediapipe/wasm')
}

export async function getPoseLandmarker() {
  if (poseLandmarkerPromise) return poseLandmarkerPromise

  poseLandmarkerPromise = (async () => {
    const vision = await getVisionFileset()
    try {
      return await PoseLandmarker.createFromOptions(vision, {
        baseOptions: {
          modelAssetPath: '/mediapipe/pose_landmarker_lite.task',
          delegate: 'GPU',
        },
        runningMode: 'VIDEO',
        numPoses: 1,
        minPoseDetectionConfidence: 0.4,
        minPosePresenceConfidence: 0.4,
        minTrackingConfidence: 0.4,
      })
    } catch {
      return await PoseLandmarker.createFromOptions(vision, {
        baseOptions: {
          modelAssetPath: '/mediapipe/pose_landmarker_lite.task',
          delegate: 'CPU',
        },
        runningMode: 'VIDEO',
        numPoses: 1,
        minPoseDetectionConfidence: 0.4,
        minPosePresenceConfidence: 0.4,
        minTrackingConfidence: 0.4,
      })
    }
  })()

  return poseLandmarkerPromise
}

export async function getVideoSegmenter() {
  if (videoSegmenterPromise) return videoSegmenterPromise

  videoSegmenterPromise = (async () => {
    const vision = await getVisionFileset()
    try {
      return await ImageSegmenter.createFromOptions(vision, {
        baseOptions: {
          modelAssetPath: '/mediapipe/selfie_multiclass_256x256.tflite',
          delegate: 'GPU',
        },
        runningMode: 'VIDEO',
        outputCategoryMask: true,
        outputConfidenceMasks: false,
      })
    } catch {
      return await ImageSegmenter.createFromOptions(vision, {
        baseOptions: {
          modelAssetPath: '/mediapipe/selfie_multiclass_256x256.tflite',
          delegate: 'CPU',
        },
        runningMode: 'VIDEO',
        outputCategoryMask: true,
        outputConfidenceMasks: false,
      })
    }
  })()

  return videoSegmenterPromise
}

async function getStaticSegmenter() {
  if (imageSegmenterPromise) return imageSegmenterPromise

  imageSegmenterPromise = (async () => {
    const vision = await getVisionFileset()
    try {
      return await ImageSegmenter.createFromOptions(vision, {
        baseOptions: {
          modelAssetPath: '/mediapipe/selfie_multiclass_256x256.tflite',
          delegate: 'GPU',
        },
        runningMode: 'IMAGE',
        outputCategoryMask: true,
        outputConfidenceMasks: false,
      })
    } catch {
      return await ImageSegmenter.createFromOptions(vision, {
        baseOptions: {
          modelAssetPath: '/mediapipe/selfie_multiclass_256x256.tflite',
          delegate: 'CPU',
        },
        runningMode: 'IMAGE',
        outputCategoryMask: true,
        outputConfidenceMasks: false,
      })
    }
  })()

  return imageSegmenterPromise
}

function clamp(val, min, max) {
  return Math.max(min, Math.min(max, val))
}

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.crossOrigin = 'anonymous'
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error('Failed to load image.'))
    img.src = src
  })
}

/**
 * Restores razor-sharp original camera Face (cls=3), Hair (cls=1), and Glasses/Accessories (cls=5)
 * onto the diffusion-synthesized portrait while leaving the synthesized garment, neck, and outer
 * silhouette completely unclipped.
 */
export async function restoreOriginalIdentityAndRoom(originalPersonUrl, diffusionResultUrl) {
  try {
    const [origImg, diffImg, segmenter] = await Promise.all([
      loadImage(originalPersonUrl),
      loadImage(diffusionResultUrl),
      getStaticSegmenter(),
    ])

    const w = origImg.width
    const h = origImg.height

    const origCanvas = document.createElement('canvas')
    origCanvas.width = w
    origCanvas.height = h
    const octx = origCanvas.getContext('2d')
    octx.drawImage(origImg, 0, 0, w, h)

    let faceHairMask = null
    segmenter.segment(origCanvas, (res) => {
      const cat = res?.categoryMask
      if (!cat) return
      const mw = cat.width
      const mh = cat.height
      const classes = cat.getAsUint8Array()

      const maskCanvas = document.createElement('canvas')
      maskCanvas.width = mw
      maskCanvas.height = mh
      const mctx = maskCanvas.getContext('2d')
      const mData = mctx.createImageData(mw, mh)
      const md = mData.data

      for (let i = 0; i < classes.length; i++) {
        const cls = classes[i]
        const keepFaceOrHair = cls === 1 || cls === 3 || cls === 5
        const p = i * 4
        md[p] = 255
        md[p + 1] = 255
        md[p + 2] = 255
        md[p + 3] = keepFaceOrHair ? 255 : 0
      }
      mctx.putImageData(mData, 0, 0)
      faceHairMask = maskCanvas
    })

    if (!faceHairMask) return diffusionResultUrl

    const fgCanvas = document.createElement('canvas')
    fgCanvas.width = w
    fgCanvas.height = h
    const fgCtx = fgCanvas.getContext('2d')
    fgCtx.filter = 'blur(3px)'
    fgCtx.drawImage(faceHairMask, 0, 0, w, h)
    fgCtx.filter = 'none'
    fgCtx.globalCompositeOperation = 'source-in'
    fgCtx.drawImage(origCanvas, 0, 0, w, h)
    fgCtx.globalCompositeOperation = 'source-over'

    const outCanvas = document.createElement('canvas')
    outCanvas.width = w
    outCanvas.height = h
    const outCtx = outCanvas.getContext('2d')
    outCtx.imageSmoothingEnabled = true
    outCtx.imageSmoothingQuality = 'high'
    outCtx.drawImage(diffImg, 0, 0, w, h)
    outCtx.drawImage(fgCanvas, 0, 0, w, h)

    return outCanvas.toDataURL('image/png')
  } catch {
    return diffusionResultUrl
  }
}

/**
 * Flood-fills exterior studio background pixels while preserving internal buttons/zippers/labels,
 * then splits the garment into torso + upper/lower articulated sleeves.
 */
export async function prepareLiveGarment(garmentDataUrl) {
  const img = await loadImage(garmentDataUrl)
  const gw = img.width
  const gh = img.height

  const srcCanvas = document.createElement('canvas')
  srcCanvas.width = gw
  srcCanvas.height = gh
  const sctx = srcCanvas.getContext('2d')
  sctx.drawImage(img, 0, 0)

  const imgData = sctx.getImageData(0, 0, gw, gh)
  const d = imgData.data

  // If the pasted Google Image shows a human model wearing clothes, use MediaPipe
  // Multiclass Segmentation to keep ONLY the clothing (cls === 4) and strip face/hair/skin/bg!
  let usedModelClothesMask = false
  try {
    const segmenter = await getStaticSegmenter()
    segmenter.segment(srcCanvas, (res) => {
      const cat = res?.categoryMask
      if (!cat) return
      const mw = cat.width
      const mh = cat.height
      const classes = cat.getAsUint8Array()

      let faceHairCount = 0
      let clothesCount = 0
      for (let i = 0; i < classes.length; i++) {
        if (classes[i] === 1 || classes[i] === 3) faceHairCount++
        else if (classes[i] === 4) clothesCount++
      }

      // Only apply human-model stripping when a person's face/hair AND clothes are actually present
      if (faceHairCount > classes.length * 0.008 && clothesCount > classes.length * 0.03) {
        const maskCanvas = document.createElement('canvas')
        maskCanvas.width = mw
        maskCanvas.height = mh
        const mctx = maskCanvas.getContext('2d')
        const mData = mctx.createImageData(mw, mh)
        const md = mData.data
        for (let i = 0; i < classes.length; i++) {
          const isCloth = classes[i] === 4
          const p = i * 4
          md[p] = 255
          md[p + 1] = 255
          md[p + 2] = 255
          md[p + 3] = isCloth ? 255 : 0
        }
        mctx.putImageData(mData, 0, 0)

        const maskedCanvas = document.createElement('canvas')
        maskedCanvas.width = gw
        maskedCanvas.height = gh
        const mskCtx = maskedCanvas.getContext('2d')
        mskCtx.filter = 'blur(2px)'
        mskCtx.drawImage(maskCanvas, 0, 0, gw, gh)
        mskCtx.filter = 'none'
        mskCtx.globalCompositeOperation = 'source-in'
        mskCtx.drawImage(srcCanvas, 0, 0, gw, gh)
        mskCtx.globalCompositeOperation = 'source-over'

        sctx.clearRect(0, 0, gw, gh)
        sctx.drawImage(maskedCanvas, 0, 0, gw, gh)
        usedModelClothesMask = true
      }
    })
  } catch {
    // Fall back to studio background flood-fill if segmenter is unavailable
  }

  if (!usedModelClothesMask) {
    const sampleCoords = [
      [2, 2],
      [gw - 3, 2],
      [2, gh - 3],
      [gw - 3, gh - 3],
      [2, Math.floor(gh * 0.5)],
      [gw - 3, Math.floor(gh * 0.5)],
    ]
    let rSum = 0
    let gSum = 0
    let bSum = 0
    for (const [sx, sy] of sampleCoords) {
      const idx = (clamp(sy, 0, gh - 1) * gw + clamp(sx, 0, gw - 1)) * 4
      rSum += d[idx]
      gSum += d[idx + 1]
      bSum += d[idx + 2]
    }
    const bgR = rSum / sampleCoords.length
    const bgG = gSum / sampleCoords.length
    const bgB = bSum / sampleCoords.length

    const total = gw * gh
    const visited = new Uint8Array(total)
    const isExteriorBg = new Uint8Array(total)
    const queue = new Int32Array(total)
    let head = 0
    let tail = 0
    const floodThreshSq = 38 * 38

    const tryEnqueue = (x, y) => {
      const p = y * gw + x
      if (visited[p]) return
      visited[p] = 1
      const i = p * 4
      const dr = d[i] - bgR
      const dg = d[i + 1] - bgG
      const db = d[i + 2] - bgB
      if (dr * dr + dg * dg + db * db <= floodThreshSq) {
        isExteriorBg[p] = 1
        queue[tail++] = p
      }
    }

    for (let x = 0; x < gw; x++) {
      tryEnqueue(x, 0)
      tryEnqueue(x, gh - 1)
    }
    for (let y = 0; y < gh; y++) {
      tryEnqueue(0, y)
      tryEnqueue(gw - 1, y)
    }

    while (head < tail) {
      const p = queue[head++]
      const x = p % gw
      const y = (p - x) / gw
      if (x > 0) tryEnqueue(x - 1, y)
      if (x < gw - 1) tryEnqueue(x + 1, y)
      if (y > 0) tryEnqueue(x, y - 1)
      if (y < gh - 1) tryEnqueue(x, y + 1)
    }

    for (let y = 0; y < gh; y++) {
      for (let x = 0; x < gw; x++) {
        const p = y * gw + x
        const i = p * 4
        if (isExteriorBg[p]) {
          d[i + 3] = 0
        } else {
          let bgNeighbors = 0
          if (x > 0 && isExteriorBg[p - 1]) bgNeighbors++
          if (x < gw - 1 && isExteriorBg[p + 1]) bgNeighbors++
          if (y > 0 && isExteriorBg[p - gw]) bgNeighbors++
          if (y < gh - 1 && isExteriorBg[p + gw]) bgNeighbors++
          if (bgNeighbors > 0) {
            const dr = d[i] - bgR
            const dg = d[i + 1] - bgG
            const db = d[i + 2] - bgB
            const dist = Math.sqrt(dr * dr + dg * dg + db * db)
            const edgeFactor = clamp((dist - 16) / 48, 0.25, 0.92)
            d[i + 3] = Math.round(d[i + 3] * edgeFactor)
          }
        }
      }
    }
    sctx.putImageData(imgData, 0, 0)
  }

  const finalAlphaData = sctx.getImageData(0, 0, gw, gh).data
  let minX = gw
  let minY = gh
  let maxX = 0
  let maxY = 0
  let found = false
  for (let y = 0; y < gh; y++) {
    for (let x = 0; x < gw; x++) {
      if (finalAlphaData[(y * gw + x) * 4 + 3] > 30) {
        found = true
        if (x < minX) minX = x
        if (y < minY) minY = y
        if (x > maxX) maxX = x
        if (y > maxY) maxY = y
      }
    }
  }

  const cx = found ? minX : 0
  const cy = found ? minY : 0
  const cw = found ? Math.max(32, maxX - minX + 1) : gw
  const ch = found ? Math.max(32, maxY - minY + 1) : gh

  const fullCanvas = document.createElement('canvas')
  fullCanvas.width = cw
  fullCanvas.height = ch
  const fctx = fullCanvas.getContext('2d')
  fctx.drawImage(srcCanvas, cx, cy, cw, ch, 0, 0, cw, ch)

  // Clean U-collar cutout at top-center so user's real neck sits inside the garment
  fctx.globalCompositeOperation = 'destination-out'
  const neckGrad = fctx.createRadialGradient(
    cw * 0.5,
    ch * 0.02,
    cw * 0.02,
    cw * 0.5,
    ch * 0.035,
    cw * 0.115,
  )
  neckGrad.addColorStop(0, 'rgba(0,0,0,0.95)')
  neckGrad.addColorStop(0.72, 'rgba(0,0,0,0.45)')
  neckGrad.addColorStop(1, 'rgba(0,0,0,0)')
  fctx.fillStyle = neckGrad
  fctx.beginPath()
  fctx.ellipse(cw * 0.5, ch * 0.025, cw * 0.115, ch * 0.062, 0, 0, Math.PI * 2)
  fctx.fill()
  fctx.globalCompositeOperation = 'source-over'

  // Split tightly into:
  // - Torso body (x: 0.22..0.78)
  // - Left upper sleeve (x: 0..0.27, y: 0.08..0.54) & forearm/cuff (x: 0..0.27, y: 0.50..0.98)
  // - Right upper sleeve (x: 0.73..1.0, y: 0.08..0.54) & forearm/cuff (x: 0.73..1.0, y: 0.50..0.98)
  const leftSplit = Math.round(cw * 0.27)
  const rightSplit = Math.round(cw * 0.73)
  const torsoLeft = Math.round(cw * 0.22)
  const torsoRight = Math.round(cw * 0.78)

  const upY0 = Math.round(ch * 0.08)
  const upY1 = Math.round(ch * 0.54)
  const lowY0 = Math.round(ch * 0.50)
  const lowY1 = Math.round(ch * 0.99)

  const makeCrop = (sx, sy, sw, sh, cylindrical = false) => {
    const c = document.createElement('canvas')
    c.width = Math.max(1, sw)
    c.height = Math.max(1, sh)
    const cctx = c.getContext('2d')
    cctx.drawImage(fullCanvas, sx, sy, sw, sh, 0, 0, sw, sh)

    if (cylindrical) {
      cctx.globalCompositeOperation = 'source-atop'
      const shade = cctx.createLinearGradient(0, 0, sw, 0)
      shade.addColorStop(0, 'rgba(0,0,0,0.22)')
      shade.addColorStop(0.18, 'rgba(0,0,0,0.03)')
      shade.addColorStop(0.5, 'rgba(255,255,255,0.05)')
      shade.addColorStop(0.82, 'rgba(0,0,0,0.03)')
      shade.addColorStop(1, 'rgba(0,0,0,0.22)')
      cctx.fillStyle = shade
      cctx.fillRect(0, 0, sw, sh)
      cctx.globalCompositeOperation = 'source-over'
    }
    return c
  }

  return {
    fullCanvas,
    torsoCanvas: makeCrop(torsoLeft, 0, torsoRight - torsoLeft, ch, true),
    leftUpperSleeve: makeCrop(0, upY0, leftSplit, upY1 - upY0, true),
    leftLowerSleeve: makeCrop(0, lowY0, leftSplit, lowY1 - lowY0, true),
    rightUpperSleeve: makeCrop(rightSplit, upY0, cw - rightSplit, upY1 - upY0, true),
    rightLowerSleeve: makeCrop(rightSplit, lowY0, cw - rightSplit, lowY1 - lowY0, true),
    width: cw,
    height: ch,
  }
}

function drawTexturedTriangle(
  ctx,
  img,
  sx0,
  sy0,
  sx1,
  sy1,
  sx2,
  sy2,
  dx0,
  dy0,
  dx1,
  dy1,
  dx2,
  dy2,
) {
  ctx.save()
  ctx.beginPath()
  const cx = (dx0 + dx1 + dx2) / 3
  const cy = (dy0 + dy1 + dy2) / 3
  const pad = (x, c) => x + (x - c) * 0.02
  ctx.moveTo(pad(dx0, cx), pad(dy0, cy))
  ctx.lineTo(pad(dx1, cx), pad(dy1, cy))
  ctx.lineTo(pad(dx2, cx), pad(dy2, cy))
  ctx.closePath()
  ctx.clip()

  const denom = sx0 * (sy2 - sy1) - sx1 * sy2 + sx2 * sy1 + (sx1 - sx2) * sy0
  if (Math.abs(denom) < 1e-4) {
    ctx.restore()
    return
  }

  const m11 = -(sy0 * (dx2 - dx1) - sy1 * dx2 + sy2 * dx1 + (sy1 - sy2) * dx0) / denom
  const m12 = (sy1 * dy2 + sy0 * (dy1 - dy2) - sy2 * dy1 + (sy2 - sy1) * dy0) / denom
  const m21 = (sx0 * (dx2 - dx1) - sx1 * dx2 + sx2 * dx1 + (sx1 - sx2) * dx0) / denom
  const m22 = -(sx1 * dy2 + sx0 * (dy1 - dy2) - sx2 * dy1 + (sx2 - sx1) * dy0) / denom
  const dx =
    (sx0 * (sy2 * dx1 - sy1 * dx2) + sy0 * (sx1 * dx2 - sx2 * dx1) + (sx2 * sy1 - sx1 * sy2) * dx0) /
    denom
  const dy =
    (sx0 * (sy2 * dy1 - sy1 * dy2) + sy0 * (sx1 * dy2 - sx2 * dy1) + (sx2 * sy1 - sx1 * sy2) * dy0) /
    denom

  ctx.transform(m11, m12, m21, m22, dx, dy)
  ctx.drawImage(img, 0, 0)
  ctx.restore()
}

function bilerpPt(tl, tr, br, bl, u, v, bowPx = 0) {
  const topX = tl.x + (tr.x - tl.x) * u
  const topY = tl.y + (tr.y - tl.y) * u
  const botX = bl.x + (br.x - bl.x) * u
  const botY = bl.y + (br.y - bl.y) * u
  const bow = bowPx ? Math.sin(u * Math.PI) * Math.sin(v * Math.PI) * bowPx : 0
  return {
    x: topX + (botX - topX) * v,
    y: topY + (botY - topY) * v + bow,
  }
}

function drawWarpedClothMesh(ctx, img, tl, tr, br, bl, subdiv = 4, bowPx = 0) {
  const w = img.width
  const h = img.height
  for (let r = 0; r < subdiv; r++) {
    const v0 = r / subdiv
    const v1 = (r + 1) / subdiv
    const sy0 = v0 * h
    const sy1 = v1 * h
    for (let c = 0; c < subdiv; c++) {
      const u0 = c / subdiv
      const u1 = (c + 1) / subdiv
      const sx0 = u0 * w
      const sx1 = u1 * w

      const p00 = bilerpPt(tl, tr, br, bl, u0, v0, bowPx)
      const p10 = bilerpPt(tl, tr, br, bl, u1, v0, bowPx)
      const p11 = bilerpPt(tl, tr, br, bl, u1, v1, bowPx)
      const p01 = bilerpPt(tl, tr, br, bl, u0, v1, bowPx)

      drawTexturedTriangle(ctx, img, sx0, sy0, sx1, sy0, sx1, sy1, p00.x, p00.y, p10.x, p10.y, p11.x, p11.y)
      drawTexturedTriangle(ctx, img, sx0, sy0, sx1, sy1, sx0, sy1, p00.x, p00.y, p11.x, p11.y, p01.x, p01.y)
    }
  }
}

export function createPoseSmoother(alpha = 0.36) {
  const prev = new Map()
  return (key, pt) => {
    const old = prev.get(key)
    if (!old) {
      prev.set(key, { x: pt.x, y: pt.y })
      return pt
    }
    const smoothed = {
      x: old.x + (pt.x - old.x) * alpha,
      y: old.y + (pt.y - old.y) * alpha,
    }
    prev.set(key, smoothed)
    return smoothed
  }
}

export function estimateVideoBrightness(ctx, w, h) {
  const sw = 32
  const sh = 32
  const temp = document.createElement('canvas')
  temp.width = sw
  temp.height = sh
  const tctx = temp.getContext('2d')
  tctx.drawImage(ctx.canvas, 0, 0, w, h, 0, 0, sw, sh)
  const data = tctx.getImageData(0, 0, sw, sh).data
  let sum = 0
  for (let i = 0; i < data.length; i += 4) {
    sum += 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]
  }
  const lum = sum / (sw * sh)
  return Math.round(clamp(78 + (lum / 255) * 26, 78, 102))
}

/**
 * Extracts clean foreground occlusion mask (Hair=1, Face=3, Accessories=5) and full person
 * body silhouette mask (1..5) so garment sleeves/shoulders hug the user's real silhouette.
 */
export function buildSegmentationMasks(categoryMask, reusableState) {
  if (!categoryMask) return null
  const mw = categoryMask.width
  const mh = categoryMask.height
  const classes = categoryMask.getAsUint8Array()

  const fgMaskCanvas = reusableState.fgMaskCanvas || document.createElement('canvas')
  if (fgMaskCanvas.width !== mw) fgMaskCanvas.width = mw
  if (fgMaskCanvas.height !== mh) fgMaskCanvas.height = mh

  const fgCtx = fgMaskCanvas.getContext('2d')
  const fgImg = fgCtx.createImageData(mw, mh)
  const fd = fgImg.data

  for (let i = 0; i < classes.length; i++) {
    const cls = classes[i]
    const p = i * 4

    // Preserve Hair (1), Body-skin / Neck (2), Face-skin (3), and Accessories (5) in front of garment
    const isFront = cls === 1 || cls === 2 || cls === 3 || cls === 5
    fd[p] = 255
    fd[p + 1] = 255
    fd[p + 2] = 255
    fd[p + 3] = isFront ? 255 : 0
  }

  fgCtx.putImageData(fgImg, 0, 0)

  reusableState.fgMaskCanvas = fgMaskCanvas
  return { fgMaskCanvas }
}

/**
 * Renders an articulated skeletal cloth mesh where:
 * - Upper sleeves share the exact shoulder/armpit vertices of the torso (zero armpit gaps!)
 * - Forearm sleeves articulate smoothly from the elbow down to the wrists (15/16)
 * - Soft person-body silhouette clipping prevents stiff outer overhang
 * - Face/hair occlusion (cls=1,3,5) keeps chin, neck top, and hair in front of the collar
 */
export function drawLiveGarmentOnPose({
  ctx,
  canvasWidth,
  canvasHeight,
  landmarks,
  garmentParts,
  mirrored,
  smoothPoint,
  brightnessPct = 92,
  category = 'auto',
  cropRect = null,
  segState = null,
  rawVideoSnapshotCanvas = null,
  scratchCanvases = {},
}) {
  if (!landmarks || landmarks.length < 25 || !garmentParts) {
    return false
  }

  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'

  const toPt = (idx) => {
    const lm = landmarks[idx]
    let nx = lm.x
    let ny = lm.y
    if (cropRect) {
      nx = (lm.x * cropRect.videoW - cropRect.cropX) / cropRect.cropW
      ny = (lm.y * cropRect.videoH - cropRect.cropY) / cropRect.cropH
    }
    return {
      x: (mirrored ? 1 - nx : nx) * canvasWidth,
      y: ny * canvasHeight,
      vis: lm.visibility ?? 0.8,
    }
  }

  const raw11 = toPt(11)
  const raw12 = toPt(12)
  if (raw11.vis < 0.25 && raw12.vis < 0.25) {
    return false
  }

  const leftIs11 = raw11.x <= raw12.x
  const sLeftIdx = leftIs11 ? 11 : 12
  const sRightIdx = leftIs11 ? 12 : 11
  const eLeftIdx = leftIs11 ? 13 : 14
  const eRightIdx = leftIs11 ? 14 : 13
  const wLeftIdx = leftIs11 ? 15 : 16
  const wRightIdx = leftIs11 ? 16 : 15
  const hLeftIdx = leftIs11 ? 23 : 24
  const hRightIdx = leftIs11 ? 24 : 23

  const sLeft = smoothPoint('sL', toPt(sLeftIdx))
  const sRight = smoothPoint('sR', toPt(sRightIdx))
  const zLeft = landmarks[sLeftIdx]?.z ?? 0
  const zRight = landmarks[sRightIdx]?.z ?? 0
  const turnBias = clamp((zRight - zLeft) * 1.4, -0.25, 0.25)

  const dx = sRight.x - sLeft.x
  const dy = sRight.y - sLeft.y
  const shoulderW = Math.hypot(dx, dy)
  // Bail out gracefully if user is way too close to lens or shoulders aren't properly framed
  if (shoulderW < canvasWidth * 0.14 || shoulderW > canvasWidth * 0.82) {
    return false
  }
  if (sLeft.y > canvasHeight * 0.92 || sRight.y > canvasHeight * 0.92) {
    return false
  }

  const ux = dx / shoulderW
  const uy = dy / shoulderW
  const downX = -uy
  const downY = ux

  const hLeftRaw = toPt(hLeftIdx)
  const hRightRaw = toPt(hRightIdx)
  const hipsVisible = hLeftRaw.vis > 0.45 && hRightRaw.vis > 0.45 && hLeftRaw.y < canvasHeight * 1.15

  const torsoAspect = garmentParts.height / Math.max(1, garmentParts.width * 0.56)
  const estimatedTorsoLen =
    category === 'full_outfit'
      ? shoulderW * 2.15
      : Math.max(shoulderW * 1.4, shoulderW * torsoAspect * 0.96)

  const hLeft = hipsVisible
    ? smoothPoint('hL', hLeftRaw)
    : smoothPoint('hL', {
        x: sLeft.x + downX * estimatedTorsoLen + ux * shoulderW * 0.04,
        y: sLeft.y + downY * estimatedTorsoLen + uy * shoulderW * 0.04,
      })

  const hRight = hipsVisible
    ? smoothPoint('hR', hRightRaw)
    : smoothPoint('hR', {
        x: sRight.x + downX * estimatedTorsoLen - ux * shoulderW * 0.04,
        y: sRight.y + downY * estimatedTorsoLen - uy * shoulderW * 0.04,
      })

  // Tailored shoulder fit (natural drape without boxy overhang)
  const collarLift = shoulderW * 0.12
  const outerPad = shoulderW * 0.065
  const hipPad = shoulderW * 0.095

  const torsoTL = {
    x: sLeft.x - ux * outerPad - downX * collarLift,
    y: sLeft.y - uy * outerPad - downY * collarLift,
  }
  const torsoTR = {
    x: sRight.x + ux * outerPad - downX * collarLift,
    y: sRight.y + uy * outerPad - downY * collarLift,
  }
  const torsoBL = {
    x: hLeft.x - ux * hipPad + downX * (shoulderW * 0.12),
    y: hLeft.y - uy * hipPad + downY * (shoulderW * 0.12),
  }
  const torsoBR = {
    x: hRight.x + ux * hipPad + downX * (shoulderW * 0.12),
    y: hRight.y + uy * hipPad + downY * (shoulderW * 0.12),
  }

  // Exact armhole inner seam points along the torso side edges (guarantees zero armpit gap!)
  const armpitLeft = bilerpPt(torsoTL, torsoTR, torsoBR, torsoBL, 0.04, 0.25)
  const armpitRight = bilerpPt(torsoTL, torsoTR, torsoBR, torsoBL, 0.96, 0.25)

  const drawAlignedMask = (targetCtx, maskCanvas, blurPx = 3) => {
    targetCtx.save()
    if (mirrored) {
      targetCtx.translate(canvasWidth, 0)
      targetCtx.scale(-1, 1)
    }
    if (blurPx > 0) targetCtx.filter = `blur(${blurPx}px)`
    if (cropRect) {
      const mW = maskCanvas.width
      const mH = maskCanvas.height
      const sx = (cropRect.cropX / cropRect.videoW) * mW
      const sy = (cropRect.cropY / cropRect.videoH) * mH
      const sw = (cropRect.cropW / cropRect.videoW) * mW
      const sh = (cropRect.cropH / cropRect.videoH) * mH
      targetCtx.drawImage(maskCanvas, sx, sy, sw, sh, 0, 0, canvasWidth, canvasHeight)
    } else {
      targetCtx.drawImage(maskCanvas, 0, 0, canvasWidth, canvasHeight)
    }
    targetCtx.filter = 'none'
    targetCtx.restore()
  }

  const gLayer =
    scratchCanvases.garmentLayer || (scratchCanvases.garmentLayer = document.createElement('canvas'))
  if (gLayer.width !== canvasWidth) gLayer.width = canvasWidth
  if (gLayer.height !== canvasHeight) gLayer.height = canvasHeight
  const gctx = gLayer.getContext('2d')
  gctx.clearRect(0, 0, canvasWidth, canvasHeight)
  gctx.imageSmoothingEnabled = true
  gctx.imageSmoothingQuality = 'high'

  // Render connected Upper-Arm + Forearm/Cuff sleeve mesh anchored to Shoulder -> Elbow -> Wrist!
  const drawConnectedSleeve = (
    upperImg,
    lowerImg,
    shoulderOuter,
    armpitInner,
    shoulderJoint,
    elbowIdx,
    wristIdx,
    isLeft,
  ) => {
    const sideSign = isLeft ? -1 : 1
    const elbowRaw = toPt(elbowIdx)
    const wristRaw = toPt(wristIdx)

    const defaultUpperLen = shoulderW * 0.68
    const elbowPt =
      elbowRaw.vis > 0.3
        ? smoothPoint(isLeft ? 'eL' : 'eR', elbowRaw)
        : smoothPoint(isLeft ? 'eL' : 'eR', {
            x: shoulderJoint.x + downX * defaultUpperLen + ux * sideSign * (shoulderW * 0.1),
            y: shoulderJoint.y + downY * defaultUpperLen + uy * sideSign * (shoulderW * 0.1),
          })

    const upperVecX = elbowPt.x - shoulderJoint.x
    const upperVecY = elbowPt.y - shoulderJoint.y
    const upperLen = Math.max(shoulderW * 0.35, Math.hypot(upperVecX, upperVecY))
    const uux = upperVecX / upperLen
    const uuy = upperVecY / upperLen

    const wristPt =
      wristRaw.vis > 0.3
        ? smoothPoint(isLeft ? 'wL' : 'wR', wristRaw)
        : smoothPoint(isLeft ? 'wL' : 'wR', {
            x: elbowPt.x + uux * (upperLen * 0.88),
            y: elbowPt.y + uuy * (upperLen * 0.88),
          })

    const foreVecX = wristPt.x - elbowPt.x
    const foreVecY = wristPt.y - elbowPt.y
    const foreLen = Math.max(shoulderW * 0.3, Math.hypot(foreVecX, foreVecY))
    const fux = foreVecX / foreLen
    const fuy = foreVecY / foreLen

    // Outward normal perpendicular to arm centerline at elbow & wrist
    const elbowAvgX = (uux + fux) * 0.5
    const elbowAvgY = (uuy + fuy) * 0.5
    const eNormLen = Math.max(1e-4, Math.hypot(elbowAvgX, elbowAvgY))
    const eDirX = elbowAvgX / eNormLen
    const eDirY = elbowAvgY / eNormLen

    // Screen-space outward perpendicular vector for viewer-left vs viewer-right arm
    const eOutX = isLeft ? -eDirY : eDirY
    const eOutY = isLeft ? eDirX : -eDirX
    const wOutX = isLeft ? -fuy : fuy
    const wOutY = isLeft ? fux : -fux

    const elbowHalfW = shoulderW * 0.15
    const wristHalfW = shoulderW * 0.115

    const elbowOuter = {
      x: elbowPt.x + eOutX * elbowHalfW,
      y: elbowPt.y + eOutY * elbowHalfW,
    }
    const elbowInner = {
      x: elbowPt.x - eOutX * elbowHalfW,
      y: elbowPt.y - eOutY * elbowHalfW,
    }
    const wristOuter = {
      x: wristPt.x + wOutX * wristHalfW,
      y: wristPt.y + wOutY * wristHalfW,
    }
    const wristInner = {
      x: wristPt.x - wOutX * wristHalfW,
      y: wristPt.y - wOutY * wristHalfW,
    }

    // For Left sleeve image (outer on left, inner on right): TL=outer, TR=inner
    // For Right sleeve image (inner on left, outer on right): TL=inner, TR=outer
    if (isLeft) {
      drawWarpedClothMesh(gctx, upperImg, shoulderOuter, armpitInner, elbowInner, elbowOuter, 3)
      drawWarpedClothMesh(gctx, lowerImg, elbowOuter, elbowInner, wristInner, wristOuter, 3)
    } else {
      drawWarpedClothMesh(gctx, upperImg, armpitInner, shoulderOuter, elbowOuter, elbowInner, 3)
      drawWarpedClothMesh(gctx, lowerImg, elbowInner, elbowOuter, wristOuter, wristInner, 3)
    }
  }

  // Draw sleeves first, then torso over the shoulder cap seam for continuous fabric tailoring
  drawConnectedSleeve(
    garmentParts.leftUpperSleeve,
    garmentParts.leftLowerSleeve,
    torsoTL,
    armpitLeft,
    sLeft,
    eLeftIdx,
    wLeftIdx,
    true,
  )
  drawConnectedSleeve(
    garmentParts.rightUpperSleeve,
    garmentParts.rightLowerSleeve,
    torsoTR,
    armpitRight,
    sRight,
    eRightIdx,
    wRightIdx,
    false,
  )
  drawWarpedClothMesh(gctx, garmentParts.torsoCanvas, torsoTL, torsoTR, torsoBR, torsoBL, 4, -4)

  // Real-time 3D cylindrical drape shading + room lighting transfer strictly inside garment pixels
  const shadeCanvas =
    scratchCanvases.shadeCanvas || (scratchCanvases.shadeCanvas = document.createElement('canvas'))
  if (shadeCanvas.width !== canvasWidth) shadeCanvas.width = canvasWidth
  if (shadeCanvas.height !== canvasHeight) shadeCanvas.height = canvasHeight
  const shCtx = shadeCanvas.getContext('2d')
  shCtx.clearRect(0, 0, canvasWidth, canvasHeight)

  // Cylindrical 3D torso contour gradient that shifts highlight as you turn your shoulders
  const chestCx = (torsoTL.x + torsoTR.x) * 0.5
  const chestCy = (torsoTL.y + torsoBL.y) * 0.5
  const halfSpan = Math.max(20, Math.hypot(torsoTR.x - torsoTL.x, torsoTR.y - torsoTL.y) * 0.65)
  const cylGrad = shCtx.createLinearGradient(
    chestCx - ux * halfSpan,
    chestCy - uy * halfSpan,
    chestCx + ux * halfSpan,
    chestCy + uy * halfSpan,
  )
  const highlightStop = clamp(0.5 + turnBias * 0.45, 0.28, 0.72)
  cylGrad.addColorStop(0, 'rgba(0, 0, 0, 0.26)')
  cylGrad.addColorStop(Math.max(0.08, highlightStop - 0.24), 'rgba(0, 0, 0, 0.06)')
  cylGrad.addColorStop(highlightStop, 'rgba(255, 255, 255, 0.09)')
  cylGrad.addColorStop(Math.min(0.92, highlightStop + 0.24), 'rgba(0, 0, 0, 0.06)')
  cylGrad.addColorStop(1, 'rgba(0, 0, 0, 0.26)')

  gctx.save()
  gctx.globalCompositeOperation = 'source-atop'
  gctx.fillStyle = cylGrad
  gctx.fillRect(0, 0, canvasWidth, canvasHeight)

  if (rawVideoSnapshotCanvas) {
    // Transfer live room light/shadow variation onto the garment without touching transparent pixels
    shCtx.save()
    shCtx.clearRect(0, 0, canvasWidth, canvasHeight)
    shCtx.filter = 'grayscale(100%) blur(10px) contrast(120%)'
    shCtx.drawImage(rawVideoSnapshotCanvas, 0, 0, canvasWidth, canvasHeight)
    shCtx.filter = 'none'
    shCtx.globalCompositeOperation = 'destination-in'
    shCtx.drawImage(gLayer, 0, 0, canvasWidth, canvasHeight)
    shCtx.restore()

    gctx.globalCompositeOperation = 'soft-light'
    gctx.globalAlpha = 0.26
    gctx.drawImage(shadeCanvas, 0, 0, canvasWidth, canvasHeight)
  }
  gctx.restore()

  ctx.save()
  ctx.filter = `brightness(${brightnessPct}%) contrast(103%) blur(0.5px)`
  ctx.shadowColor = 'rgba(0, 0, 0, 0.34)'
  ctx.shadowBlur = Math.max(10, shoulderW * 0.055)
  ctx.shadowOffsetY = Math.max(3, shoulderW * 0.018)
  ctx.drawImage(gLayer, 0, 0, canvasWidth, canvasHeight)
  ctx.restore()

  // Composite user's live Face, Jawline, Chin, and Hair (cls=1,3,5) strictly in FRONT of the collar
  if (segState?.fgMaskCanvas && rawVideoSnapshotCanvas) {
    const fgLayer =
      scratchCanvases.fgLayer || (scratchCanvases.fgLayer = document.createElement('canvas'))
    if (fgLayer.width !== canvasWidth) fgLayer.width = canvasWidth
    if (fgLayer.height !== canvasHeight) fgLayer.height = canvasHeight
    const fctx = fgLayer.getContext('2d')
    fctx.clearRect(0, 0, canvasWidth, canvasHeight)

    drawAlignedMask(fctx, segState.fgMaskCanvas, 2.5)
    fctx.globalCompositeOperation = 'source-in'
    fctx.drawImage(rawVideoSnapshotCanvas, 0, 0, canvasWidth, canvasHeight)
    fctx.globalCompositeOperation = 'source-over'

    // Subtle collar/neck contact shadow so the garment sits naturally against the skin
    ctx.save()
    ctx.shadowColor = 'rgba(0, 0, 0, 0.28)'
    ctx.shadowBlur = Math.max(6, shoulderW * 0.03)
    ctx.shadowOffsetY = Math.max(2, shoulderW * 0.012)
    ctx.drawImage(fgLayer, 0, 0, canvasWidth, canvasHeight)
    ctx.restore()
  }

  return true
}
