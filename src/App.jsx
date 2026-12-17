import { useCallback, useEffect, useRef, useState } from 'react'
import Header from './components/Header'
import FittingStage from './components/FittingStage'
import ClothingDropzone from './components/ClothingDropzone'
import StudioRack from './components/StudioRack'
import LookbookHistory from './components/LookbookHistory'
import { restoreOriginalIdentityAndRoom } from './utils/liveMirrorAr'

const API_KEY_STORAGE = 'fitmirror_gemini_api_key'
const HF_TOKEN_STORAGE = 'fitmirror_hf_token'
const THEME_STORAGE = 'fitmirror_theme'

export default function App() {
  const mirrorRef = useRef(null)

  const [theme, setTheme] = useState(() => {
    try {
      const saved = window.localStorage.getItem(THEME_STORAGE)
      if (saved === 'light' || saved === 'dark') return saved
    } catch {
      // ignore storage errors
    }
    return 'light'
  })

  const [apiKey, setApiKey] = useState(() => {
    try {
      return window.localStorage.getItem(API_KEY_STORAGE) || ''
    } catch {
      return ''
    }
  })
  const [hfToken, setHfToken] = useState(() => {
    try {
      return window.localStorage.getItem(HF_TOKEN_STORAGE) || ''
    } catch {
      return ''
    }
  })
  const [hasEnvKey, setHasEnvKey] = useState(false)
  const [hasEnvHfToken, setHasEnvHfToken] = useState(false)
  const [selectedModel, setSelectedModel] = useState('neural-vton')
  const [autoTryOn, setAutoTryOn] = useState(false)

  const [, setCameraReady] = useState(false)
  const [garment, setGarment] = useState(null)
  const [category, setCategory] = useState('auto')
  const [customInstruction, setCustomInstruction] = useState('')

  const [isGenerating, setIsGenerating] = useState(false)
  const [isAnimatingVideo, setIsAnimatingVideo] = useState(false)
  const [error, setError] = useState('')
  const [lastCapturedPerson, setLastCapturedPerson] = useState(null)
  const [currentResult, setCurrentResult] = useState(null)
  const [history, setHistory] = useState([])

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme)
    try {
      window.localStorage.setItem(THEME_STORAGE, theme)
    } catch {
      // ignore storage errors
    }
  }, [theme])

  useEffect(() => {
    fetch('/api/health')
      .then((r) => r.json())
      .then((data) => {
        if (data?.hasEnvKey) setHasEnvKey(true)
        if (data?.hasEnvHfToken) setHasEnvHfToken(true)
      })
      .catch(() => {})
  }, [])

  const handleSaveKeys = ({ geminiKey, hfToken: nextHf }) => {
    setApiKey(geminiKey)
    setHfToken(nextHf)
    try {
      if (geminiKey) {
        window.localStorage.setItem(API_KEY_STORAGE, geminiKey)
      } else {
        window.localStorage.removeItem(API_KEY_STORAGE)
      }
      if (nextHf) {
        window.localStorage.setItem(HF_TOKEN_STORAGE, nextHf)
      } else {
        window.localStorage.removeItem(HF_TOKEN_STORAGE)
      }
    } catch {
      // ignore storage errors
    }
  }

  const runVirtualTryOn = useCallback(
    async ({ personFrame, targetGarment, garmentCategory }) => {
      if (!personFrame || !targetGarment?.dataUrl) return

      setIsGenerating(true)
      setError('')
      setLastCapturedPerson(personFrame)

      try {
        const headers = { 'Content-Type': 'application/json' }
        if (apiKey?.trim()) {
          headers['x-gemini-api-key'] = apiKey.trim()
        }
        if (hfToken?.trim()) {
          headers['x-hf-token'] = hfToken.trim()
        }

        const res = await fetch('/api/try-on', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            personImage: personFrame,
            garmentImage: targetGarment.dataUrl,
            category: garmentCategory || category,
            customInstruction,
            model: selectedModel,
          }),
        })

        const rawBody = await res.text()
        let payload = null
        try {
          payload = JSON.parse(rawBody)
        } catch {
          throw new Error(
            `Server returned non-JSON response (HTTP ${res.status}): ${rawBody.slice(0, 120)}`,
          )
        }
        if (!res.ok) {
          throw new Error(payload?.error || 'Virtual try-on request failed.')
        }

        const crispResultUrl = await restoreOriginalIdentityAndRoom(
          personFrame,
          payload.resultDataUrl,
        )

        const entry = {
          id: `${Date.now()}`,
          mode: payload.mode || 'neural_vton',
          resultDataUrl: crispResultUrl,
          videoDataUrl: null,
          videoEngine: null,
          stylistNote: (payload.stylistNote || '').replace(/\u2014/g, ','),
          framingTip: payload.framingTip || null,
          modelUsed: payload.modelUsed,
          personFrame,
          garmentDataUrl: targetGarment.dataUrl,
          garmentName: targetGarment.name || 'Selected Garment',
        }

        setCurrentResult(entry)
        setHistory((prev) => [entry, ...prev].slice(0, 12))
      } catch (err) {
        setError((err?.message || 'Could not generate fitted portrait.').replace(/\u2014/g, ','))
      } finally {
        setIsGenerating(false)
      }
    },
    [apiKey, category, customInstruction, hfToken, selectedModel],
  )

  const handleGenerateMirrorVideo = useCallback(async () => {
    if (!currentResult?.resultDataUrl || isAnimatingVideo || isGenerating) return

    setIsAnimatingVideo(true)
    setError('')

    try {
      const headers = { 'Content-Type': 'application/json' }
      if (hfToken?.trim()) {
        headers['x-hf-token'] = hfToken.trim()
      }

      const res = await fetch('/api/animate-fit', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          fittedImage: currentResult.resultDataUrl,
          garmentName: currentResult.garmentName,
        }),
      })

      const rawBody = await res.text()
      let payload = null
      try {
        payload = JSON.parse(rawBody)
      } catch {
        throw new Error(
          `Video server returned non-JSON response (HTTP ${res.status}): ${rawBody.slice(0, 120)}`,
        )
      }

      if (!res.ok || !payload?.videoDataUrl) {
        throw new Error(payload?.error || 'Could not generate mirror video.')
      }

      const targetId = currentResult.id
      setCurrentResult((prev) =>
        prev && prev.id === targetId
          ? { ...prev, videoDataUrl: payload.videoDataUrl, videoEngine: payload.engineName }
          : prev,
      )
      setHistory((prev) =>
        prev.map((item) =>
          item.id === targetId
            ? { ...item, videoDataUrl: payload.videoDataUrl, videoEngine: payload.engineName }
            : item,
        ),
      )
    } catch (err) {
      setError((err?.message || 'Could not generate mirror video.').replace(/\u2014/g, ','))
    } finally {
      setIsAnimatingVideo(false)
    }
  }, [currentResult, hfToken, isAnimatingVideo, isGenerating])

  const handleGarmentReady = useCallback(
    (nextGarment, nextCategory = null) => {
      setGarment(nextGarment)
      if (nextCategory) setCategory(nextCategory)
      setError('')
      if (!nextGarment) return

      if (autoTryOn && mirrorRef.current?.isReady()) {
        const liveFrame = mirrorRef.current.captureFrame()
        if (liveFrame) {
          runVirtualTryOn({
            personFrame: liveFrame,
            targetGarment: nextGarment,
            garmentCategory: nextCategory || category,
          })
        }
      }
    },
    [autoTryOn, category, runVirtualTryOn],
  )

  const handleManualCaptureTryOn = useCallback(
    (capturedFrame) => {
      if (!garment) {
        setError('Select a piece from the Studio Wardrobe or paste an image first.')
        return
      }
      runVirtualTryOn({
        personFrame: capturedFrame,
        targetGarment: garment,
        garmentCategory: category,
      })
    },
    [category, garment, runVirtualTryOn],
  )

  return (
    <div className="min-h-screen flex flex-col">
      <Header
        apiKey={apiKey}
        hfToken={hfToken}
        hasEnvKey={hasEnvKey}
        hasEnvHfToken={hasEnvHfToken}
        onSaveKeys={handleSaveKeys}
        selectedModel={selectedModel}
        onSelectModel={setSelectedModel}
        autoTryOn={autoTryOn}
        onToggleAutoTryOn={() => setAutoTryOn((v) => !v)}
        theme={theme}
        onToggleTheme={() => setTheme((t) => (t === 'light' ? 'dark' : 'light'))}
      />

      <main className="flex-1 mx-auto w-full max-w-[1380px] px-4 sm:px-8 py-8 sm:py-10">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-start">
          <div className="lg:col-span-7">
            <FittingStage
              ref={mirrorRef}
              onCameraStatusChange={setCameraReady}
              onManualCaptureTryOn={handleManualCaptureTryOn}
              onGenerateMirrorVideo={handleGenerateMirrorVideo}
              garment={garment}
              isGenerating={isGenerating}
              isAnimatingVideo={isAnimatingVideo}
              result={currentResult}
              error={error}
              lastCapturedPerson={lastCapturedPerson}
            />
          </div>

          <div className="lg:col-span-5">
            <ClothingDropzone
              garment={garment}
              onGarmentReady={handleGarmentReady}
              category={category}
              onCategoryChange={setCategory}
              customInstruction={customInstruction}
              onCustomInstructionChange={setCustomInstruction}
            />
          </div>
        </div>

        <StudioRack
          activePresetId={garment?.presetId || null}
          onSelectGarment={(nextGarment, nextCategory) =>
            handleGarmentReady(nextGarment, nextCategory)
          }
        />

        <LookbookHistory
          items={history}
          activeId={currentResult?.id}
          onSelect={(entry) => {
            setCurrentResult(entry)
            setLastCapturedPerson(entry.personFrame)
          }}
          onClear={() => setHistory([])}
        />
      </main>

      <footer
        className="mt-20 border-t"
        style={{
          backgroundColor: 'var(--bg-obsidian)',
          borderColor: 'var(--border-hairline)',
          color: 'var(--ink-obsidian)',
        }}
      >
        <div className="mx-auto max-w-[1380px] px-4 sm:px-8 py-14">
          <p className="font-editorial text-2xl sm:text-3xl leading-snug max-w-3xl uppercase tracking-[0.03em]">
            &ldquo;FITMIRROR&rdquo; IS A VIRTUAL FITTING ATELIER FOR EXPLORING SILHOUETTE, DRAPE, AND EVERYDAY DRESSING THROUGH YOUR LIVE CAMERA.
          </p>

          <div
            className="mt-10 pt-8 border-t grid grid-cols-1 sm:grid-cols-3 gap-6 text-xs"
            style={{ borderColor: 'rgba(245, 244, 240, 0.16)' }}
          >
            <div>
              <p className="uppercase tracking-[0.14em] font-semibold mb-2 text-white">
                Atelier Sections
              </p>
              <div className="flex flex-wrap gap-4">
                <a href="#mirror-stage" className="min-h-11 inline-flex items-center underline underline-offset-4 text-neutral-300">
                  Mirror
                </a>
                <a href="#studio-rack" className="min-h-11 inline-flex items-center underline underline-offset-4 text-neutral-300">
                  Wardrobe
                </a>
                <a href="#lookbook" className="min-h-11 inline-flex items-center underline underline-offset-4 text-neutral-300">
                  Lookbook
                </a>
              </div>
            </div>

            <div>
              <p className="uppercase tracking-[0.14em] font-semibold mb-2 text-white">
                Keyboard Shortcuts
              </p>
              <p className="text-neutral-300 leading-relaxed">
                Press Cmd/Ctrl + V to paste any clothing image from Google Images. Press Esc to close dialogs.
              </p>
            </div>

            <div>
              <p className="uppercase tracking-[0.14em] font-semibold mb-2 text-white">
                Synthesis Pipeline
              </p>
              <p className="text-neutral-300 leading-relaxed">
                Google Gemini multimodal garment analysis paired with neural virtual try-on diffusion and Wan 2.2 mirror video generation.
              </p>
            </div>
          </div>
        </div>
      </footer>
    </div>
  )
}
