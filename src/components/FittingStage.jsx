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
import { buildDecartVtonPrompt, connectDecartLiveVton } from '../utils/decartRealtime'

const FittingStage = forwardRef(function FittingStage(
  {
    onCameraStatusChange,
    onManualCaptureTryOn,
    garment,
    category,
    customInstruction,
    decartConfigured,
    decartApiKey,
    onOpenKeysModal,
    isGenerating,
    result,
    error,
    lastCapturedPerson,
  },
  ref,
) {
  const videoRef = useRef(null)
  const decartVideoRef = useRef(null)
  const liveCanvasRef = useRef(null)
  const streamRef = useRef(null)
  const decartClientRef = useRef(null)
  const uploadInputRef = useRef(null)
  const garmentPartsRef = useRef(null)

  const [cameraActive, setCameraActive] = useState(false)
  const [cameraError, setCameraError] = useState('')
  const [mirrored, setMirrored] = useState(true)

  // Live modes:
  // 'neural_video' = Real-time WebRTC Decart Lucy VTON (true generative cloth replacement in video!)
  // 'local_guide'  = Client-side MediaPipe pose guide (OFF by default so it never pretends to be generative cloth)
  const [liveNeuralVideo, setLiveNeuralVideo] = useState(false)
  const [decartState, setDecartState] = useState('idle') // 'idle' | 'connecting' | 'connected' | 'error'
  const [decartError, setDecartError] = useState('')
  const [localArGuide, setLocalArGuide] = useState(false)
  const [liveTrackState, setLiveTrackState] = useState('idle')

  const [uploadedPersonPhoto, setUploadedPersonPhoto] = useState(null)
  const [countdown, setCountdown] = useState(null)
  const [flashEffect, setFlashEffect] = useState(false)
  const [showOriginalFrame, setShowOriginalFrame] = useState(false)
  const [elapsedSec, setElapsedSec] = useState(0)

  const hasGarment = Boolean(garment)
  const garmentName = garment?.name || ''

  const disconnectDecart = useCallback(() => {
    if (decartClientRef.current) {
      try {
        decartClientRef.current.disconnect()
      } catch {
        // ignore disconnect cleanup errors
      }
      decartClientRef.current = null
    }
    if (decartVideoRef.current) {
      decartVideoRef.current.srcObject = null
    }
    setDecartState('idle')
  }, [])

  // Prepare garment texture only when Local 2D Fit Guide is enabled
  useEffect(() => {
    let cancelled = false
    if (!garment?.dataUrl || !localArGuide) {
      garmentPartsRef.current = null
      return
    }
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
  }, [garment?.dataUrl, localArGuide])

  useEffect(() => {
    if (!isGenerating) {
      setElapsedSec(0)
      return
    }
    const timer = window.setInterval(() => {
      setElapsedSec((s) => s + 1)
    }, 1000)
    return () => window.clearInterval(timer)
  }, [isGenerating])

  const stopCamera = useCallback(() => {
    disconnectDecart()
    setLiveNeuralVideo(false)
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop())
      streamRef.current = null
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null
    }
    setCameraActive(false)
    setLiveTrackState('idle')
    onCameraStatusChange?.(false)
  }, [disconnectDecart, onCameraStatusChange])

  const startCamera = useCallback(async () => {
    setCameraError('')
    setDecartError('')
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
      if (decartClientRef.current) {
        try {
          decartClientRef.current.disconnect()
        } catch {
          // ignore
        }
      }
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((track) => track.stop())
      }
    }
  }, [])

  // Manage Decart WebRTC Live Neural Video VTON session
  useEffect(() => {
    const shouldStreamDecart = Boolean(
      liveNeuralVideo && cameraActive && streamRef.current && garment?.dataUrl && decartConfigured,
    )

    if (!shouldStreamDecart) {
      disconnectDecart()
      return
    }

    let cancelled = false
    setDecartState('connecting')
    setDecartError('')

    connectDecartLiveVton({
      localStream: streamRef.current,
      decartApiKey,
      garmentDataUrl: garment.dataUrl,
      garmentName: garment.name,
      category,
      customInstruction,
      mirrored,
      onRemoteStream: (remoteStream) => {
        if (cancelled) return
        if (decartVideoRef.current) {
          decartVideoRef.current.srcObject = remoteStream
          decartVideoRef.current.play().catch(() => {})
        }
        setDecartState('connected')
      },
      onConnectionChange: (state) => {
        if (cancelled) return
        if (state === 'connected') setDecartState('connected')
        else if (state === 'connecting' || state === 'reconnecting') setDecartState('connecting')
      },
      onError: (msg) => {
        if (cancelled) return
        setDecartError(msg)
        setDecartState('error')
      },
    })
      .then((client) => {
        if (cancelled) {
          client.disconnect()
          return
        }
        decartClientRef.current = client
      })
      .catch((err) => {
        if (cancelled) return
        setDecartError(err?.message || 'Could not start Decart live neural video.')
        setDecartState('error')
        setLiveNeuralVideo(false)
      })

    return () => {
      cancelled = true
      disconnectDecart()
    }
    // Intentionally reconnect only when toggle/camera/key/mirror changes; garment swaps update live via .set() below!
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [liveNeuralVideo, cameraActive, decartConfigured, decartApiKey, mirrored])

  // Hot-swap garment inside an already-connected Decart Live Neural Video session
  useEffect(() => {
    const client = decartClientRef.current
    if (!client || !liveNeuralVideo || decartState !== 'connected' || !garment?.dataUrl) return
    const promptText = buildDecartVtonPrompt(garment.name, category, customInstruction)
    client
      .set({
        prompt: promptText,
        image: garment.dataUrl,
      })
      .catch(() => {})
  }, [category, customInstruction, decartState, garment?.dataUrl, garment?.name, liveNeuralVideo])

  const handleToggleLiveNeuralVideo = () => {
    if (liveNeuralVideo) {
      setLiveNeuralVideo(false)
      return
    }
    if (!decartConfigured) {
      setDecartError(
        'Real-time generative video requires a Decart API key (platform.decart.ai). Add it in "Set Keys", or use "Capture Neural Fit" for free photorealistic fitting.',
      )
      onOpenKeysModal?.()
      return
    }
    if (!hasGarment) {
      setDecartError('Select or paste a garment first to start Live Neural Video.')
      return
    }
    setLocalArGuide(false)
    setLiveNeuralVideo(true)
  }

  // Local 30fps MediaPipe 2D Guide loop (only when explicitly enabled by user)
  const showLocalGuideCanvas = Boolean(
    cameraActive && !uploadedPersonPhoto && !liveNeuralVideo && localArGuide && hasGarment,
  )

  useEffect(() => {
    if (!showLocalGuideCanvas) {
      setLiveTrackState('idle')
      return
    }

    let cancelled = false
    let rafId = null
    let landmarker = null
    let segmenter = null
    let lastVideoTime = -1
    let lastTs = 0
    let frameCounter = 0
    let cachedBrightness = 92
    const smoothPoint = createPoseSmoother(0.36)
    const rawSnapshotCanvas = document.createElement('canvas')
    rawSnapshotCanvas.width = 768
    rawSnapshotCanvas.height = 1024
    const reusableSegState = {}
    const scratchCanvases = {}
    let latestLandmarks = null
    let latestSegMasks = null

    setLiveTrackState('loading')

    const tick = () => {
      if (cancelled) return
      const video = videoRef.current
      const canvas = liveCanvasRef.current

      if (video && canvas && video.readyState >= 2 && video.videoWidth > 0) {
        const vw = video.videoWidth
        const vh = video.videoHeight
        const cw = canvas.width
        const ch = canvas.height
        const targetRatio = cw / ch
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

        const rctx = rawSnapshotCanvas.getContext('2d')
        rctx.save()
        if (mirrored) {
          rctx.translate(cw, 0)
          rctx.scale(-1, 1)
        }
        rctx.drawImage(video, cropX, cropY, cropW, cropH, 0, 0, cw, ch)
        rctx.restore()

        const ctx = canvas.getContext('2d')
        ctx.drawImage(rawSnapshotCanvas, 0, 0, cw, ch)

        if (frameCounter % 15 === 0) {
          cachedBrightness = estimateVideoBrightness(ctx, cw, ch)
        }
        frameCounter += 1

        if (landmarker) {
          if (video.currentTime !== lastVideoTime) {
            lastVideoTime = video.currentTime
            const nowMs = Math.max(lastTs + 1, performance.now())
            lastTs = nowMs
            try {
              const res = landmarker.detectForVideo(video, nowMs)
              latestLandmarks = res?.landmarks?.[0] || null
            } catch {
              latestLandmarks = null
            }

            if (segmenter && frameCounter % 2 === 0) {
              try {
                segmenter.segmentForVideo(video, nowMs + 0.5, (segRes) => {
                  latestSegMasks = buildSegmentationMasks(
                    segRes?.categoryMask,
                    reusableSegState,
                  )
                })
              } catch {
                // keep previous mask
              }
            }
          }

          if (latestLandmarks && garmentPartsRef.current) {
            const tracked = drawLiveGarmentOnPose({
              ctx,
              canvasWidth: cw,
              canvasHeight: ch,
              landmarks: latestLandmarks,
              garmentParts: garmentPartsRef.current,
              mirrored,
              smoothPoint,
              brightnessPct: cachedBrightness,
              category,
              cropRect: { cropX, cropY, cropW, cropH, videoW: vw, videoH: vh },
              segState: latestSegMasks,
              rawVideoSnapshotCanvas: rawSnapshotCanvas,
              scratchCanvases,
            })
            setLiveTrackState(tracked ? 'tracking' : 'searching')
          } else if (latestLandmarks === null && frameCounter % 10 === 0) {
            setLiveTrackState((prev) => (prev === 'loading' ? 'loading' : 'searching'))
          }
        }
      }

      rafId = window.requestAnimationFrame(tick)
    }

    Promise.all([getPoseLandmarker(), getVideoSegmenter().catch(() => null)])
      .then(([loadedPose, loadedSeg]) => {
        if (cancelled) return
        landmarker = loadedPose
        segmenter = loadedSeg
        setLiveTrackState('searching')
      })
      .catch(() => {
        if (!cancelled) setLiveTrackState('error')
      })

    rafId = window.requestAnimationFrame(tick)

    return () => {
      cancelled = true
      if (rafId !== null) window.cancelAnimationFrame(rafId)
    }
  }, [category, mirrored, showLocalGuideCanvas])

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
    if (countdown !== null || isGenerating) return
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

  const handleDownloadResult = () => {
    if (!result?.resultDataUrl) return
    const link = document.createElement('a')
    link.href = result.resultDataUrl
    link.download = `fitmirror-look-${Date.now()}.png`
    link.click()
  }

  const subjectReady = Boolean(cameraActive || uploadedPersonPhoto)
  const canFitNow = subjectReady && hasGarment && !isGenerating
  const showDecartVideo = Boolean(cameraActive && liveNeuralVideo && decartState === 'connected')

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
          {showDecartVideo
            ? 'Live Neural Video (Lucy VTON)'
            : liveNeuralVideo && decartState === 'connecting'
              ? 'Connecting Neural Video...'
              : showLocalGuideCanvas
                ? liveTrackState === 'tracking'
                  ? 'Local 2D Fit Guide'
                  : 'Align Shoulders in Mirror'
                : cameraActive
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
        {/* Frame 1: Live Mirror (Raw Mirror / Decart Generative Video / Optional Local Guide) */}
        <div className="flex flex-col">
          <div className="flex items-center justify-between gap-2 mb-2 min-h-11">
            <h2 className="text-[11px] uppercase tracking-[0.14em] font-semibold whitespace-nowrap">
              {uploadedPersonPhoto ? 'Subject Portrait' : 'Subject Mirror'}
            </h2>
            {cameraActive && (
              <div className="flex items-center gap-3 shrink-0">
                <button
                  type="button"
                  role="switch"
                  aria-checked={liveNeuralVideo}
                  onClick={handleToggleLiveNeuralVideo}
                  className="min-h-11 px-1 text-[11px] uppercase tracking-[0.11em] font-semibold underline underline-offset-4 whitespace-nowrap"
                  style={{
                    color: liveNeuralVideo ? 'var(--accent)' : 'var(--ink-primary)',
                  }}
                >
                  {liveNeuralVideo ? 'Live Neural Video: On' : 'Live Neural Video'}
                </button>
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
            {/* Raw Live Camera Feed */}
            <video
              ref={videoRef}
              width="720"
              height="960"
              playsInline
              muted
              className={`w-full h-full object-cover ${
                cameraActive && !uploadedPersonPhoto && !showLocalGuideCanvas && !showDecartVideo
                  ? 'block'
                  : cameraActive && (showLocalGuideCanvas || showDecartVideo)
                    ? 'absolute inset-0 opacity-0 pointer-events-none'
                    : 'hidden'
              } ${mirrored ? '-scale-x-100' : ''}`}
            />

            {/* Real-Time Generative Neural Video Stream (Decart Lucy VTON via WebRTC) */}
            <video
              ref={decartVideoRef}
              width="720"
              height="960"
              playsInline
              muted
              autoPlay
              className={`w-full h-full object-cover ${showDecartVideo ? 'block' : 'hidden'}`}
            />

            {/* Optional Local 2D Fit Guide Canvas */}
            {showLocalGuideCanvas && (
              <canvas
                ref={liveCanvasRef}
                width={768}
                height={1024}
                aria-label="Live mirror with local 2D garment alignment guide"
                className="w-full h-full object-cover block"
              />
            )}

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
                  Frame your upper body in your live camera, paste any outfit from Google, and click Capture Neural Fit (or connect Decart for live neural video).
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

            {/* Status badges inside live mirror */}
            {cameraActive && liveNeuralVideo && decartState === 'connecting' && (
              <div className="pointer-events-none absolute top-3 left-3 px-2.5 py-1 bg-black/80 text-[10px] uppercase tracking-[0.12em] text-white font-medium">
                Starting WebRTC Neural Video...
              </div>
            )}

            {cameraActive && showLocalGuideCanvas && (
              <div className="pointer-events-none absolute top-3 left-3 px-2.5 py-1 bg-black/75 text-[10px] uppercase tracking-[0.12em] text-white font-medium">
                {liveTrackState === 'loading'
                  ? 'Loading Pose Guide...'
                  : liveTrackState === 'tracking'
                    ? `2D Pose Guide: ${garmentName}`
                    : 'Step Back: Show Shoulders & Chest'}
              </div>
            )}

            {/* Clean Silhouette Framing Guide when camera is live */}
            {cameraActive && !showLocalGuideCanvas && !showDecartVideo && (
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

          {decartError && (
            <p
              role="alert"
              className="mt-2 text-xs border px-3 py-2 leading-relaxed"
              style={{
                backgroundColor: 'var(--status-warn-bg)',
                borderColor: 'var(--border-hairline)',
                color: 'var(--status-warn-ink)',
              }}
            >
              {decartError}
            </p>
          )}

          {subjectReady && (
            <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
              <div className="flex flex-wrap items-center gap-3.5">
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
                {cameraActive && hasGarment && !liveNeuralVideo && (
                  <button
                    type="button"
                    role="switch"
                    aria-checked={localArGuide}
                    onClick={() => setLocalArGuide((v) => !v)}
                    className="min-h-11 text-[11px] uppercase tracking-[0.12em] underline underline-offset-4"
                    style={{ color: localArGuide ? 'var(--accent)' : 'var(--ink-muted)' }}
                  >
                    2D Guide: {localArGuide ? 'On' : 'Off'}
                  </button>
                )}
              </div>

              {cameraActive && (
                <button
                  type="button"
                  disabled={!hasGarment || isGenerating || countdown !== null}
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

        {/* Frame 2: Tailored High-Resolution Diffusion Portrait */}
        <div className="flex flex-col">
          <div className="flex items-center justify-between gap-2 mb-2 min-h-11">
            <h2 className="text-[11px] uppercase tracking-[0.14em] font-semibold whitespace-nowrap">
              Neural Studio Fit
            </h2>

            {result?.resultDataUrl && (
              <div className="flex items-center gap-3 shrink-0">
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
                  onClick={handleDownloadResult}
                  className="min-h-11 text-[11px] uppercase tracking-[0.12em] font-semibold underline underline-offset-4 whitespace-nowrap"
                  style={{ color: 'var(--ink-primary)' }}
                >
                  Download PNG
                </button>
              </div>
            )}
          </div>

          <div
            className="relative aspect-[3/4] w-full flex items-center justify-center overflow-hidden"
            style={{ backgroundColor: 'var(--bg-stone)' }}
          >
            {isGenerating ? (
              <div
                role="status"
                aria-live="polite"
                className="relative w-full h-full flex flex-col items-center justify-center p-6 text-center"
              >
                {lastCapturedPerson && (
                  <img
                    src={lastCapturedPerson}
                    alt=""
                    width="768"
                    height="1024"
                    className="absolute inset-0 w-full h-full object-cover opacity-20"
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
                    Tailoring in Progress ({elapsedSec}s)
                  </p>
                  <p className="font-editorial text-2xl leading-tight mt-1">
                    Draping Fabric &amp; Silhouette
                  </p>
                  <p
                    className="text-xs mt-2 leading-relaxed"
                    style={{ color: 'var(--ink-secondary)' }}
                  >
                    Synthesizing realistic fabric folds, sleeve cuffs, and natural lighting. Typical render time is 20 to 35 seconds.
                  </p>
                </div>
              </div>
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
                  Photorealistic Cloth Fit
                </p>
                <p
                  className="text-xs leading-relaxed"
                  style={{ color: 'var(--ink-secondary)' }}
                >
                  {!subjectReady && !hasGarment
                    ? 'Start your live camera or load a portrait, then select any piece and click Capture Neural Fit for realistic fabric replacement.'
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
                  {result.modelUsed}
                </p>
              </div>
            ) : (
              <p className="text-xs" style={{ color: 'var(--ink-muted)' }}>
                Capture Neural Fit synthesizes real fabric drape; Live Neural Video streams real-time Lucy VTON when a Decart key is set.
              </p>
            )}
          </div>
        </div>
      </div>

      {/* Primary Focal CTA */}
      <div
        className="mt-6 pt-5 border-t flex flex-col sm:flex-row sm:items-center justify-between gap-4"
        style={{ borderColor: 'var(--border-hairline)' }}
      >
        <p className="text-xs" style={{ color: 'var(--ink-secondary)' }}>
          {canFitNow
            ? `Piece in hand: ${garmentName}`
            : !subjectReady
              ? 'Step 01: Start camera, upload a portrait, or choose the studio model.'
              : !hasGarment
                ? 'Step 02: Paste an outfit from Google Images (Cmd/Ctrl + V) or pick from the Wardrobe.'
                : 'Synthesizing high-resolution portrait...'}
        </p>

        <button
          type="button"
          disabled={!canFitNow}
          onClick={() => {
            const frame = captureCurrentFrame()
            if (frame) onManualCaptureTryOn?.(frame)
          }}
          className="min-h-12 px-8 rounded-none text-xs uppercase tracking-[0.16em] font-semibold transition-colors disabled:opacity-40 shrink-0"
          style={{
            backgroundColor: canFitNow ? 'var(--accent)' : 'var(--ink-primary)',
            color: 'var(--accent-ink)',
          }}
        >
          {isGenerating ? 'Synthesizing Fit...' : 'Capture Neural Fit'}
        </button>
      </div>
    </section>
  )
})

export default FittingStage
