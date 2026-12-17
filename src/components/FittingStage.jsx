import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react'
import { fileToNormalizedDataUrl, normalizeImageDataUrl } from '../utils/imageUtils'
import {
  buildSegmentationMasks,
  createPoseSmoother,
  drawLiveGarmentOnPose,
  estimateVideoBrightness,
  getPoseLandmarker,
  getVideoSegmenter,
  prepareLiveGarment,
} from '../utils/liveMirrorAr'

const FittingStage = forwardRef(function FittingStage(
  {
    onCameraStatusChange,
    onManualCaptureTryOn,
    onGenerateMirrorVideo,
    garment,
    isGenerating,
    isAnimatingVideo,
    result,
    error,
    lastCapturedPerson,
  },
  ref,
) {
  const videoRef = useRef(null)
  const liveCanvasRef = useRef(null)
  const garmentPartsRef = useRef(null)
  const streamRef = useRef(null)
  const uploadInputRef = useRef(null)

  const [cameraActive, setCameraActive] = useState(false)
  const [cameraError, setCameraError] = useState('')
  const [mirrored, setMirrored] = useState(true)
  const [localArGuide, setLocalArGuide] = useState(true)
  const [liveTrackState, setLiveTrackState] = useState('idle')
  const [uploadedPersonPhoto, setUploadedPersonPhoto] = useState(null)
  const [countdown, setCountdown] = useState(null)
  const [flashEffect, setFlashEffect] = useState(false)
  const [showOriginalFrame, setShowOriginalFrame] = useState(false)
  const [preferVideoView, setPreferVideoView] = useState(true)
  const [elapsedSec, setElapsedSec] = useState(0)

  const hasGarment = Boolean(garment)
  const garmentName = garment?.name || ''
  const isBusy = isGenerating || isAnimatingVideo

  useEffect(() => {
    if (!isBusy) {
      setElapsedSec(0)
      return
    }
    const timer = window.setInterval(() => {
      setElapsedSec((s) => s + 1)
    }, 1000)
    return () => window.clearInterval(timer)
  }, [isBusy])

  // Automatically display video whenever a newly generated video arrives
  useEffect(() => {
    if (result?.videoDataUrl) {
      setPreferVideoView(true)
    }
  }, [result?.videoDataUrl])

  // Prepare transparent garment parts for 2D pose-tracked guide overlay
  useEffect(() => {
    let cancelled = false
    garmentPartsRef.current = null
    if (!garment?.dataUrl) return undefined
    prepareLiveGarment(garment.dataUrl)
      .then((parts) => {
        if (!cancelled) garmentPartsRef.current = parts
      })
      .catch(() => {
        if (!cancelled) garmentPartsRef.current = null
      })
    return () => {
      cancelled = true
    }
  }, [garment?.dataUrl])

  // 2D Pose-Tracked Guide Overlay loop on live camera
  useEffect(() => {
    const active = cameraActive && !uploadedPersonPhoto && localArGuide && hasGarment
    if (!active) {
      setLiveTrackState('idle')
      const canvas = liveCanvasRef.current
      if (canvas) {
        const ctx = canvas.getContext('2d')
        ctx?.clearRect(0, 0, canvas.width, canvas.height)
      }
      return undefined
    }

    let cancelled = false
    let rafId = 0
    const smoother = createPoseSmoother(0.42)
    const segReusableState = {}
    const scratchCanvases = {}
    const snapshotCanvas = document.createElement('canvas')
    let lastTimestamp = 0

    setLiveTrackState('loading')

    Promise.all([getPoseLandmarker(), getVideoSegmenter()])
      .then(([landmarker, segmenter]) => {
        if (cancelled) return
        setLiveTrackState('tracking')

        const renderFrame = () => {
          if (cancelled) return
          const video = videoRef.current
          const canvas = liveCanvasRef.current
          const parts = garmentPartsRef.current

          if (video && canvas && video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0) {
            const vw = video.videoWidth
            const vh = video.videoHeight
            // Match the aspect-[3/4] object-cover frame 1:1
            const targetW = 720
            const targetH = 960
            const targetAspect = targetW / targetH
            const videoAspect = vw / vh

            let cropW = vw
            let cropH = vh
            let cropX = 0
            let cropY = 0
            if (videoAspect > targetAspect) {
              cropW = Math.round(vh * targetAspect)
              cropX = Math.round((vw - cropW) * 0.5)
            } else if (videoAspect < targetAspect) {
              cropH = Math.round(vw / targetAspect)
              cropY = Math.round((vh - cropH) * 0.5)
            }

            if (canvas.width !== targetW || canvas.height !== targetH) {
              canvas.width = targetW
              canvas.height = targetH
            }
            if (snapshotCanvas.width !== targetW || snapshotCanvas.height !== targetH) {
              snapshotCanvas.width = targetW
              snapshotCanvas.height = targetH
            }

            const ctx = canvas.getContext('2d')
            const snapCtx = snapshotCanvas.getContext('2d')
            if (ctx && snapCtx) {
              const now = performance.now()
              if (now > lastTimestamp) {
                lastTimestamp = now

                // Draw cropped & mirror-matched raw video frame for lighting transfer + face/hair occlusion
                snapCtx.save()
                snapCtx.clearRect(0, 0, targetW, targetH)
                if (mirrored) {
                  snapCtx.translate(targetW, 0)
                  snapCtx.scale(-1, 1)
                }
                snapCtx.drawImage(video, cropX, cropY, cropW, cropH, 0, 0, targetW, targetH)
                snapCtx.restore()

                ctx.clearRect(0, 0, targetW, targetH)

                const poseRes = landmarker.detectForVideo(video, now)
                const rawLandmarks = poseRes?.landmarks?.[0]
                if (rawLandmarks && parts) {
                  const segRes = segmenter?.segmentForVideo(video, now)
                  const masks = segRes?.categoryMask
                    ? buildSegmentationMasks(segRes.categoryMask, segReusableState)
                    : null
                  const brightnessPct = estimateVideoBrightness(snapCtx, targetW, targetH)
                  drawLiveGarmentOnPose({
                    ctx,
                    canvasWidth: targetW,
                    canvasHeight: targetH,
                    landmarks: rawLandmarks,
                    garmentParts: parts,
                    mirrored,
                    smoothPoint: smoother,
                    brightnessPct,
                    category: garment?.category || 'auto',
                    cropRect: { videoW: vw, videoH: vh, cropX, cropY, cropW, cropH },
                    segState: masks,
                    rawVideoSnapshotCanvas: snapshotCanvas,
                    scratchCanvases,
                  })
                }
              }
            }
          }
          rafId = window.requestAnimationFrame(renderFrame)
        }

        rafId = window.requestAnimationFrame(renderFrame)
      })
      .catch((err) => {
        console.error('[2D Guide] MediaPipe init error:', err)
        if (!cancelled) setLiveTrackState('error')
      })

    return () => {
      cancelled = true
      if (rafId) window.cancelAnimationFrame(rafId)
    }
  }, [cameraActive, uploadedPersonPhoto, localArGuide, hasGarment, mirrored, garment?.category])

  const stopCamera = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop())
      streamRef.current = null
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null
    }
    setCameraActive(false)
    onCameraStatusChange?.(false)
  }, [onCameraStatusChange])

  const startCamera = useCallback(async () => {
    setCameraError('')
    setUploadedPersonPhoto(null)
    try {
      if (!navigator.mediaDevices?.getUserMedia) {
        throw new Error('Camera access is unavailable in this browser. Upload a portrait instead.')
      }
      stopCamera()
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          width: { ideal: 1280 },
          height: { ideal: 960 },
          facingMode: 'user',
        },
        audio: false,
      })
      streamRef.current = stream
      if (videoRef.current) {
        videoRef.current.srcObject = stream
        await videoRef.current.play()
      }
      setCameraActive(true)
      onCameraStatusChange?.(true)
    } catch (err) {
      setCameraError(
        err?.message || 'Camera permission was declined. Allow camera access or upload a portrait.',
      )
      setCameraActive(false)
      onCameraStatusChange?.(false)
    }
  }, [onCameraStatusChange, stopCamera])

  useEffect(() => {
    return () => {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((track) => track.stop())
      }
    }
  }, [])

  const captureCurrentFrame = useCallback(() => {
    if (uploadedPersonPhoto) {
      return uploadedPersonPhoto
    }
    const video = videoRef.current
    if (!video || !cameraActive || video.readyState < 2) {
      return null
    }

    const outW = 768
    const outH = 1024
    const vw = video.videoWidth || 960
    const vh = video.videoHeight || 720
    const targetRatio = outW / outH
    const videoRatio = vw / vh

    let cropW = vw
    let cropH = vh
    let cropX = 0
    let cropY = 0
    if (videoRatio > targetRatio) {
      cropW = vh * targetRatio
      cropX = (vw - cropW) / 2
    } else {
      cropH = vw / targetRatio
      cropY = (vh - cropH) / 2
    }

    const canvas = document.createElement('canvas')
    canvas.width = outW
    canvas.height = outH
    const ctx = canvas.getContext('2d')

    if (mirrored) {
      ctx.translate(outW, 0)
      ctx.scale(-1, 1)
    }
    ctx.drawImage(video, cropX, cropY, cropW, cropH, 0, 0, outW, outH)

    setFlashEffect(true)
    window.setTimeout(() => setFlashEffect(false), 160)

    return canvas.toDataURL('image/jpeg', 0.92)
  }, [cameraActive, mirrored, uploadedPersonPhoto])

  useImperativeHandle(
    ref,
    () => ({
      captureFrame: captureCurrentFrame,
      isReady: () => Boolean(cameraActive || uploadedPersonPhoto),
    }),
    [cameraActive, captureCurrentFrame, uploadedPersonPhoto],
  )

  const handlePoseCountdown = () => {
    if (countdown !== null || isBusy) return
    let remaining = 3
    setCountdown(remaining)
    const interval = window.setInterval(() => {
      remaining -= 1
      if (remaining <= 0) {
        window.clearInterval(interval)
        setCountdown(null)
        const frame = captureCurrentFrame()
        if (frame) {
          onManualCaptureTryOn?.(frame)
        }
      } else {
        setCountdown(remaining)
      }
    }, 1000)
  }

  const handlePersonFileUpload = async (e) => {
    const file = e.target.files?.[0]
    if (!file) return
    try {
      stopCamera()
      const normalized = await fileToNormalizedDataUrl(file, 'image/jpeg')
      setUploadedPersonPhoto(normalized)
      setCameraError('')
      onCameraStatusChange?.(true)
    } catch (err) {
      setCameraError(err?.message || 'Could not decode portrait file.')
    } finally {
      e.target.value = ''
    }
  }

  const handleLoadStudioModel = async () => {
    try {
      stopCamera()
      const normalized = await normalizeImageDataUrl('/garments/sample-model.png', 'image/jpeg')
      setUploadedPersonPhoto(normalized)
      setCameraError('')
      onCameraStatusChange?.(true)
    } catch (err) {
      setCameraError(err?.message || 'Could not load studio model portrait.')
    }
  }

  const handleDownload = () => {
    if (result?.videoDataUrl && preferVideoView) {
      const link = document.createElement('a')
      link.href = result.videoDataUrl
      link.download = `fitmirror-video-${Date.now()}.mp4`
      link.click()
      return
    }
    if (!result?.resultDataUrl) return
    const link = document.createElement('a')
    link.href = result.resultDataUrl
    link.download = `fitmirror-look-${Date.now()}.png`
    link.click()
  }

  const subjectReady = Boolean(cameraActive || uploadedPersonPhoto)
  const canFitNow = subjectReady && hasGarment && !isBusy
  const showingVideo = Boolean(result?.videoDataUrl && preferVideoView && !showOriginalFrame)

  return (
    <section id="mirror-stage" aria-labelledby="fitting-stage-heading" className="scroll-mt-6">
      <div
        className="flex flex-wrap items-end justify-between gap-4 pb-4 mb-5 border-b"
        style={{ borderColor: 'var(--border-hairline)' }}
      >
        <div>
          <p
            className="text-[11px] uppercase tracking-[0.16em] font-medium mb-1"
            style={{ color: 'var(--ink-muted)' }}
          >
            01 / Fitting Diptych
          </p>
          <h1 id="fitting-stage-heading" className="font-editorial text-4xl sm:text-5xl leading-[0.98]">
            Style leads. <span className="italic">Fit completes it.</span>
          </h1>
        </div>

        <span className="text-xs font-medium inline-flex items-center gap-2" style={{ color: 'var(--ink-secondary)' }}>
          <span
            aria-hidden="true"
            className="w-2 h-2"
            style={{
              backgroundColor: cameraActive ? 'var(--accent)' : 'var(--border-hairline)',
            }}
          />
          {cameraActive
            ? 'Live Mirror Active'
            : uploadedPersonPhoto
              ? 'Studio Portrait Ready'
              : 'Mirror on Standby'}
        </span>
      </div>

      <input
        ref={uploadInputRef}
        id="subject-portrait-upload"
        type="file"
        accept="image/*"
        onChange={handlePersonFileUpload}
        className="sr-only"
      />

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
        {/* Frame 1: Clean Live Camera Mirror or Portrait */}
        <div className="flex flex-col">
          <div className="flex items-center justify-between gap-2 mb-2 min-h-11">
            <h2 className="text-[11px] uppercase tracking-[0.14em] font-semibold whitespace-nowrap">
              {uploadedPersonPhoto ? 'Subject Portrait' : 'Subject Mirror'}
            </h2>
            {cameraActive && (
              <div className="flex items-center gap-3">
                {hasGarment && (
                  <button
                    type="button"
                    role="switch"
                    aria-checked={localArGuide}
                    onClick={() => setLocalArGuide((v) => !v)}
                    className="min-h-11 px-1 text-[11px] uppercase tracking-[0.11em] underline underline-offset-4 whitespace-nowrap"
                    style={{
                      color: localArGuide ? 'var(--accent-terracotta)' : 'var(--ink-secondary)',
                    }}
                    title={
                      liveTrackState === 'loading'
                        ? 'Loading 2D pose tracker...'
                        : 'Toggle live 2D pose-tracked garment guide'
                    }
                  >
                    {localArGuide ? '2D Guide: On' : '2D Guide: Off'}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setMirrored((m) => !m)}
                  aria-pressed={mirrored}
                  className="min-h-11 px-1 text-[11px] uppercase tracking-[0.11em] underline underline-offset-4 whitespace-nowrap"
                  style={{ color: 'var(--ink-secondary)' }}
                >
                  {mirrored ? 'Mirrored' : 'True View'}
                </button>
              </div>
            )}
          </div>

          <div
            className="relative aspect-[3/4] w-full flex items-center justify-center overflow-hidden"
            style={{ backgroundColor: 'var(--bg-stone)' }}
          >
            <video
              ref={videoRef}
              width="720"
              height="960"
              playsInline
              muted
              className={`w-full h-full object-cover ${
                cameraActive && !uploadedPersonPhoto ? 'block' : 'hidden'
              } ${mirrored ? '-scale-x-100' : ''}`}
            />

            <canvas
              ref={liveCanvasRef}
              aria-hidden="true"
              className={`pointer-events-none absolute inset-0 w-full h-full object-cover ${
                cameraActive && !uploadedPersonPhoto && localArGuide && hasGarment ? 'block' : 'hidden'
              }`}
            />

            {uploadedPersonPhoto && (
              <img
                src={uploadedPersonPhoto}
                alt="Selected subject portrait for fitting"
                width="768"
                height="1024"
                fetchPriority="high"
                className="w-full h-full object-cover"
              />
            )}

            {!cameraActive && !uploadedPersonPhoto && (
              <div className="p-7 text-center max-w-xs flex flex-col items-center">
                <p className="font-editorial text-3xl leading-tight mb-2">
                  Enter the Fitting Mirror
                </p>
                <p
                  className="text-xs leading-relaxed mb-6"
                  style={{ color: 'var(--ink-secondary)' }}
                >
                  Frame your upper body in your live camera, paste any outfit from Google, and click Capture Neural Fit or Generate Mirror Video.
                </p>

                <button
                  type="button"
                  onClick={startCamera}
                  className="w-full min-h-11 px-5 rounded-none text-xs uppercase tracking-[0.14em] font-semibold transition-colors inline-flex items-center justify-center gap-2.5"
                  style={{
                    backgroundColor: 'var(--ink-primary)',
                    color: 'var(--bg-canvas)',
                  }}
                >
                  <svg
                    aria-hidden="true"
                    width="15"
                    height="15"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.75"
                  >
                    <path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z" />
                    <circle cx="12" cy="13" r="4" />
                  </svg>
                  Start Live Camera
                </button>

                <div className="mt-4 flex flex-wrap items-center justify-center gap-4">
                  <button
                    type="button"
                    onClick={() => uploadInputRef.current?.click()}
                    className="min-h-11 px-1 text-[11px] uppercase tracking-[0.12em] font-medium underline underline-offset-4"
                    style={{ color: 'var(--ink-primary)' }}
                  >
                    Upload Portrait
                  </button>
                  <button
                    type="button"
                    onClick={handleLoadStudioModel}
                    className="min-h-11 px-1 text-[11px] uppercase tracking-[0.12em] font-medium underline underline-offset-4"
                    style={{ color: 'var(--accent)' }}
                  >
                    Use Studio Model
                  </button>
                </div>

                {cameraError && (
                  <p
                    role="alert"
                    className="mt-4 text-xs border px-3 py-2 text-left"
                    style={{
                      backgroundColor: 'var(--status-err-bg)',
                      borderColor: 'var(--border-hairline)',
                      color: 'var(--status-err-ink)',
                    }}
                  >
                    {cameraError}
                  </p>
                )}
              </div>
            )}

            {cameraActive && (
              <div className="pointer-events-none absolute inset-3 border border-white/35 flex flex-col items-center justify-between py-2.5">
                <span className="px-2.5 py-1 bg-black/70 text-[10px] uppercase tracking-[0.14em] text-white font-medium">
                  Frame Shoulders &amp; Torso
                </span>
                <svg
                  aria-hidden="true"
                  viewBox="0 0 200 240"
                  className="w-4/5 h-4/5 text-white/35"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.25"
                  strokeDasharray="5 5"
                >
                  <ellipse cx="100" cy="54" rx="26" ry="33" />
                  <path d="M32 232 C34 150, 56 112, 100 112 C144 112, 166 150, 168 232" />
                </svg>
              </div>
            )}

            {countdown !== null && (
              <div className="absolute inset-0 z-20 bg-black/65 flex flex-col items-center justify-center text-white">
                <span className="font-editorial text-8xl leading-none">{countdown}</span>
                <span className="mt-2 text-[11px] uppercase tracking-[0.16em]">Hold Pose</span>
              </div>
            )}

            {flashEffect && <div className="absolute inset-0 z-30 bg-white/80 pointer-events-none" />}
          </div>

          {subjectReady && (
            <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
              <div className="flex flex-wrap items-center gap-4">
                {cameraActive ? (
                  <button
                    type="button"
                    onClick={stopCamera}
                    className="min-h-11 text-[11px] uppercase tracking-[0.12em] font-medium underline underline-offset-4"
                    style={{ color: 'var(--ink-primary)' }}
                  >
                    Stop Camera
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={startCamera}
                    className="min-h-11 text-[11px] uppercase tracking-[0.12em] font-medium underline underline-offset-4"
                    style={{ color: 'var(--ink-primary)' }}
                  >
                    Switch to Camera
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => uploadInputRef.current?.click()}
                  className="min-h-11 text-[11px] uppercase tracking-[0.12em] font-medium underline underline-offset-4"
                  style={{ color: 'var(--ink-secondary)' }}
                >
                  Change Portrait
                </button>
              </div>

              {cameraActive && (
                <button
                  type="button"
                  disabled={!hasGarment || isBusy || countdown !== null}
                  onClick={handlePoseCountdown}
                  className="min-h-11 text-[11px] uppercase tracking-[0.12em] font-medium underline underline-offset-4 disabled:opacity-40"
                  style={{ color: 'var(--accent)' }}
                >
                  3s Pose Timer
                </button>
              )}
            </div>
          )}
        </div>

        {/* Frame 2: Tailored Neural Fit Photo + Animated Wan 2.2 Mirror Video */}
        <div className="flex flex-col">
          <div className="flex items-center justify-between gap-2 mb-2 min-h-11">
            <h2 className="text-[11px] uppercase tracking-[0.14em] font-semibold whitespace-nowrap">
              {showingVideo ? 'Mirror Video Fit' : 'Neural Studio Fit'}
            </h2>

            {result?.resultDataUrl && (
              <div className="flex items-center gap-3 shrink-0">
                {result.videoDataUrl && (
                  <button
                    type="button"
                    onClick={() => setPreferVideoView((v) => !v)}
                    className="min-h-11 text-[11px] uppercase tracking-[0.12em] font-medium underline underline-offset-4 whitespace-nowrap"
                    style={{ color: 'var(--accent)' }}
                  >
                    {preferVideoView ? 'View Photo' : 'View Video'}
                  </button>
                )}
                {lastCapturedPerson && (
                  <button
                    type="button"
                    onMouseDown={() => setShowOriginalFrame(true)}
                    onMouseUp={() => setShowOriginalFrame(false)}
                    onMouseLeave={() => setShowOriginalFrame(false)}
                    onTouchStart={() => setShowOriginalFrame(true)}
                    onTouchEnd={() => setShowOriginalFrame(false)}
                    onKeyDown={(e) => {
                      if (e.key === ' ' || e.key === 'Enter') setShowOriginalFrame(true)
                    }}
                    onKeyUp={() => setShowOriginalFrame(false)}
                    className="min-h-11 text-[11px] uppercase tracking-[0.12em] underline underline-offset-4 select-none whitespace-nowrap"
                    style={{ color: 'var(--ink-secondary)' }}
                  >
                    Hold Original
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleDownload}
                  className="min-h-11 text-[11px] uppercase tracking-[0.12em] font-semibold underline underline-offset-4 whitespace-nowrap"
                  style={{ color: 'var(--ink-primary)' }}
                >
                  {showingVideo ? 'Download MP4' : 'Download PNG'}
                </button>
              </div>
            )}
          </div>

          <div
            className="relative aspect-[3/4] w-full flex items-center justify-center overflow-hidden"
            style={{ backgroundColor: 'var(--bg-stone)' }}
          >
            {isBusy ? (
              <div
                role="status"
                aria-live="polite"
                className="relative w-full h-full flex flex-col items-center justify-center p-6 text-center"
              >
                {(isAnimatingVideo ? result?.resultDataUrl : lastCapturedPerson) && (
                  <img
                    src={isAnimatingVideo ? result.resultDataUrl : lastCapturedPerson}
                    alt=""
                    width="768"
                    height="1024"
                    className="absolute inset-0 w-full h-full object-cover opacity-25"
                  />
                )}
                <div
                  className="relative z-10 border px-6 py-5 max-w-xs"
                  style={{
                    backgroundColor: 'var(--bg-canvas)',
                    borderColor: 'var(--border-hairline)',
                  }}
                >
                  <p
                    className="text-[11px] uppercase tracking-[0.14em]"
                    style={{ color: 'var(--accent)' }}
                  >
                    {isAnimatingVideo
                      ? `Generating Mirror Video (${elapsedSec}s)`
                      : `Tailoring in Progress (${elapsedSec}s)`}
                  </p>
                  <p className="font-editorial text-2xl leading-tight mt-1">
                    {isAnimatingVideo
                      ? 'Animating 3D Mirror Turn'
                      : 'Draping Fabric & Silhouette'}
                  </p>
                  <p
                    className="text-xs mt-2 leading-relaxed"
                    style={{ color: 'var(--ink-secondary)' }}
                  >
                    {isAnimatingVideo
                      ? 'Wan 2.2 14B diffusion is turning your fitted portrait into a realistic moving mirror clip (~35 to 45 seconds).'
                      : 'Synthesizing realistic fabric folds, sleeve cuffs, and natural lighting. Typical render time is 20 to 35 seconds.'}
                  </p>
                </div>
              </div>
            ) : showingVideo ? (
              <video
                width="768"
                height="1024"
                src={result.videoDataUrl}
                autoPlay
                loop
                muted
                playsInline
                controls
                aria-label={`Generated mirror video wearing ${result.garmentName || 'selected garment'}`}
                className="w-full h-full object-cover"
              />
            ) : result?.resultDataUrl ? (
              <>
                <img
                  src={
                    showOriginalFrame && lastCapturedPerson
                      ? lastCapturedPerson
                      : result.resultDataUrl
                  }
                  alt={`Tailored look wearing ${result.garmentName || 'selected garment'}`}
                  width="768"
                  height="1024"
                  fetchPriority="high"
                  className="w-full h-full object-cover"
                />
                {showOriginalFrame && (
                  <span className="absolute top-3 left-3 px-2.5 py-1 bg-black/80 text-[10px] uppercase tracking-[0.14em] text-white font-medium">
                    Original Subject
                  </span>
                )}
              </>
            ) : (
              <div className="p-7 text-center max-w-xs">
                <p className="font-editorial italic text-3xl leading-tight mb-2">
                  Photorealistic Fit &amp; Video
                </p>
                <p
                  className="text-xs leading-relaxed"
                  style={{ color: 'var(--ink-secondary)' }}
                >
                  {!subjectReady && !hasGarment
                    ? 'Start your live camera or load a portrait, select any garment, click Capture Neural Fit, then Generate Mirror Video to see yourself move in it.'
                    : !subjectReady
                      ? `Selected piece: ${garmentName}. Start your camera or use the studio model to fit it.`
                      : !hasGarment
                        ? 'Your camera is ready. Paste any clothing photo (Cmd/Ctrl + V) or choose a piece from the Wardrobe below.'
                        : `Ready to fit "${garmentName}". Click Capture Neural Fit below to wear it photorealistically.`}
                </p>
              </div>
            )}
          </div>

          <div className="pt-2 min-h-11 flex items-center">
            {error ? (
              <div
                role="alert"
                className="w-full border px-3.5 py-2.5 text-xs leading-relaxed break-words"
                style={{
                  backgroundColor: 'var(--status-err-bg)',
                  borderColor: 'var(--border-hairline)',
                  color: 'var(--status-err-ink)',
                }}
              >
                {error}
              </div>
            ) : result?.stylistNote ? (
              <div className="w-full py-1">
                <p className="font-editorial italic text-lg leading-snug">
                  &ldquo;{result.stylistNote}&rdquo;
                </p>
                <p
                  className="text-[11px] uppercase tracking-[0.1em] mt-1"
                  style={{ color: 'var(--ink-muted)' }}
                >
                  {showingVideo && result.videoEngine
                    ? `${result.modelUsed} + ${result.videoEngine}`
                    : result.modelUsed}
                </p>
              </div>
            ) : (
              <p className="text-xs" style={{ color: 'var(--ink-muted)' }}>
                First fit your look with Capture Neural Fit, then click Generate Mirror Video for real moving fabric video.
              </p>
            )}
          </div>
        </div>
      </div>

      {/* Primary Focal Actions */}
      <div
        className="mt-6 pt-5 border-t flex flex-col sm:flex-row sm:items-center justify-between gap-4"
        style={{ borderColor: 'var(--border-hairline)' }}
      >
        <p className="text-xs" style={{ color: 'var(--ink-secondary)' }}>
          {isAnimatingVideo
            ? 'Generating moving mirror video...'
            : isGenerating
              ? 'Synthesizing high-resolution portrait...'
              : canFitNow
                ? `Piece in hand: ${garmentName}`
                : !subjectReady
                  ? 'Step 01: Start camera, upload a portrait, or choose the studio model.'
                  : 'Step 02: Paste an outfit from Google Images (Cmd/Ctrl + V) or pick from the Wardrobe.'}
        </p>

        <div className="flex flex-wrap items-center gap-3 shrink-0">
          {result?.resultDataUrl && (
            <button
              type="button"
              disabled={isBusy}
              onClick={onGenerateMirrorVideo}
              className="min-h-12 px-6 border rounded-none text-xs uppercase tracking-[0.14em] font-semibold transition-colors disabled:opacity-40"
              style={{
                backgroundColor: 'var(--bg-canvas)',
                borderColor: 'var(--border-strong)',
                color: 'var(--ink-primary)',
              }}
            >
              {isAnimatingVideo
                ? 'Generating Video...'
                : result.videoDataUrl
                  ? 'Regenerate Mirror Video'
                  : 'Generate Mirror Video'}
            </button>
          )}

          <button
            type="button"
            disabled={!canFitNow}
            onClick={() => {
              const frame = captureCurrentFrame()
              if (frame) onManualCaptureTryOn?.(frame)
            }}
            className="min-h-12 px-8 rounded-none text-xs uppercase tracking-[0.16em] font-semibold transition-colors disabled:opacity-40"
            style={{
              backgroundColor: canFitNow ? 'var(--accent)' : 'var(--ink-primary)',
              color: 'var(--accent-ink)',
            }}
          >
            {isGenerating ? 'Synthesizing Fit...' : 'Capture Neural Fit'}
          </button>
        </div>
      </div>
    </section>
  )
})

export default FittingStage
