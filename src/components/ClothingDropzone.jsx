import { useCallback, useEffect, useRef, useState } from 'react'
import {
  extractImageUrlFromHtmlOrText,
  fileToNormalizedDataUrl,
  normalizeImageDataUrl,
} from '../utils/imageUtils'

const CATEGORIES = [
  { id: 'auto', label: 'Auto' },
  { id: 'top', label: 'Top' },
  { id: 'outerwear', label: 'Outerwear' },
  { id: 'full_outfit', label: 'Full Look' },
  { id: 'bottom', label: 'Trousers' },
]

export default function ClothingDropzone({
  garment,
  onGarmentReady,
  category,
  onCategoryChange,
  customInstruction,
  onCustomInstructionChange,
}) {
  const fileInputRef = useRef(null)
  const [urlInput, setUrlInput] = useState('')
  const [loadingGarment, setLoadingGarment] = useState(false)
  const [garmentError, setGarmentError] = useState('')
  const [dragActive, setDragActive] = useState(false)
  const [pastedNotice, setPastedNotice] = useState('')

  const notifyLoaded = (label) => {
    setPastedNotice(`Loaded: ${label}`)
    window.setTimeout(() => setPastedNotice(''), 2500)
  }

  const loadRemoteOrDataImage = useCallback(
    async (rawUrl, sourceLabel = 'Web Garment') => {
      setLoadingGarment(true)
      setGarmentError('')
      try {
        let baseDataUrl = rawUrl
        if (!rawUrl.startsWith('data:image/')) {
          const res = await fetch('/api/fetch-image', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ url: rawUrl }),
          })
          const rawBody = await res.text()
          let payload = null
          try {
            payload = JSON.parse(rawBody)
          } catch {
            throw new Error(`Image proxy error (HTTP ${res.status}): ${rawBody.slice(0, 100)}`)
          }
          if (!res.ok || !payload.dataUrl) {
            throw new Error(payload.error || 'Could not load image from URL.')
          }
          baseDataUrl = payload.dataUrl
        }
        const normalized = await normalizeImageDataUrl(baseDataUrl, 'image/jpeg')
        notifyLoaded(sourceLabel)
        onGarmentReady({
          dataUrl: normalized,
          name: sourceLabel,
        })
      } catch (err) {
        setGarmentError(err?.message || 'Failed to load clothing image.')
      } finally {
        setLoadingGarment(false)
      }
    },
    [onGarmentReady],
  )

  const handleImageFile = useCallback(
    async (file, labelOverride = null) => {
      setLoadingGarment(true)
      setGarmentError('')
      try {
        const label = labelOverride || file.name || 'Uploaded Garment'
        const normalized = await fileToNormalizedDataUrl(file, 'image/jpeg')
        notifyLoaded(label)
        onGarmentReady({
          dataUrl: normalized,
          name: label,
        })
      } catch (err) {
        setGarmentError(err?.message || 'Could not read image file.')
      } finally {
        setLoadingGarment(false)
      }
    },
    [onGarmentReady],
  )

  useEffect(() => {
    const onWindowPaste = (e) => {
      const activeTag = document.activeElement?.tagName?.toLowerCase()
      const isTypingInOtherInput =
        (activeTag === 'input' || activeTag === 'textarea') &&
        document.activeElement?.dataset?.pasteUrlInput !== 'true'

      const items = Array.from(e.clipboardData?.items || [])
      const imageItem = items.find((item) => item.type.startsWith('image/'))

      if (imageItem) {
        e.preventDefault()
        const blob = imageItem.getAsFile()
        if (blob) {
          handleImageFile(blob, 'Clipboard Garment')
        }
        return
      }

      if (isTypingInOtherInput) return

      const htmlData = e.clipboardData?.getData('text/html') || ''
      const textData = e.clipboardData?.getData('text/plain') || ''
      const extractedUrl = extractImageUrlFromHtmlOrText(htmlData, textData)

      if (extractedUrl) {
        e.preventDefault()
        setUrlInput(extractedUrl.startsWith('data:') ? '' : extractedUrl)
        loadRemoteOrDataImage(extractedUrl, 'Google Images Garment')
      }
    }

    window.addEventListener('paste', onWindowPaste)
    return () => window.removeEventListener('paste', onWindowPaste)
  }, [handleImageFile, loadRemoteOrDataImage])

  const handleDrop = async (e) => {
    e.preventDefault()
    setDragActive(false)

    const droppedFile = e.dataTransfer?.files?.[0]
    if (droppedFile && droppedFile.type.startsWith('image/')) {
      await handleImageFile(droppedFile, droppedFile.name || 'Dropped Garment')
      return
    }

    const html = e.dataTransfer?.getData('text/html') || ''
    const uri =
      e.dataTransfer?.getData('text/uri-list') || e.dataTransfer?.getData('text/plain') || ''
    const extracted = extractImageUrlFromHtmlOrText(html, uri)
    if (extracted) {
      await loadRemoteOrDataImage(extracted, 'Dragged Web Garment')
    }
  }

  const handleUrlSubmit = async (e) => {
    e.preventDefault()
    if (!urlInput.trim()) return
    await loadRemoteOrDataImage(urlInput.trim(), 'Web Garment URL')
  }

  return (
    <section aria-labelledby="garment-atelier-heading" className="space-y-6">
      <div
        className="flex items-end justify-between gap-4 pb-4 border-b"
        style={{ borderColor: 'var(--border-hairline)' }}
      >
        <div>
          <p
            className="text-[11px] uppercase tracking-[0.16em] font-medium mb-1"
            style={{ color: 'var(--ink-muted)' }}
          >
            02 / Garment Atelier
          </p>
          <h2 id="garment-atelier-heading" className="font-editorial text-3xl sm:text-4xl leading-none">
            Paste <span className="italic">or Select</span>
          </h2>
        </div>

        {pastedNotice ? (
          <span
            role="status"
            className="text-xs font-medium"
            style={{ color: 'var(--status-ok-ink)' }}
          >
            {pastedNotice}
          </span>
        ) : (
          <span
            className="text-[11px] uppercase tracking-[0.12em]"
            style={{ color: 'var(--ink-muted)' }}
          >
            Cmd / Ctrl + V
          </span>
        )}
      </div>

      {/* Warm Stone Editorial Drop / Paste Surface */}
      <div
        onDragOver={(e) => {
          e.preventDefault()
          setDragActive(true)
        }}
        onDragLeave={() => setDragActive(false)}
        onDrop={handleDrop}
        className="border rounded-none p-6 transition-colors"
        style={{
          backgroundColor: dragActive ? 'var(--accent-tint)' : 'var(--bg-stone)',
          borderColor: dragActive ? 'var(--accent)' : 'var(--border-hairline)',
        }}
      >
        <input
          ref={fileInputRef}
          id="garment-file-input"
          type="file"
          accept="image/*"
          onChange={(e) => {
            const f = e.target.files?.[0]
            if (f) handleImageFile(f)
            e.target.value = ''
          }}
          className="sr-only"
        />

        {loadingGarment ? (
          <div role="status" className="py-10 text-center">
            <p className="font-editorial text-2xl">Preparing Garment...</p>
            <p className="text-xs mt-1" style={{ color: 'var(--ink-secondary)' }}>
              Normalizing studio frame for fitting
            </p>
          </div>
        ) : garment ? (
          <div className="flex flex-col sm:flex-row items-center gap-5">
            <img
              src={garment.dataUrl}
              alt={garment.name}
              width="360"
              height="360"
              fetchPriority="high"
              className="w-36 h-36 aspect-square object-contain bg-white p-2 shrink-0"
            />
            <div className="flex-1 min-w-0 text-center sm:text-left">
              <p
                className="text-[11px] uppercase tracking-[0.14em]"
                style={{ color: 'var(--accent)' }}
              >
                Active Piece
              </p>
              <p className="font-editorial text-2xl leading-tight mt-0.5 truncate">
                {garment.name}
              </p>
              <p className="text-xs mt-1.5 leading-relaxed" style={{ color: 'var(--ink-secondary)' }}>
                Copy any garment on Google Images and press Cmd/Ctrl + V to swap.
              </p>
              <div className="mt-3 flex flex-wrap justify-center sm:justify-start gap-5">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="min-h-11 text-[11px] uppercase tracking-[0.12em] font-medium underline underline-offset-4"
                  style={{ color: 'var(--ink-primary)' }}
                >
                  Browse File
                </button>
                <button
                  type="button"
                  onClick={() => onGarmentReady(null)}
                  className="min-h-11 text-[11px] uppercase tracking-[0.12em] font-medium underline underline-offset-4"
                  style={{ color: 'var(--ink-secondary)' }}
                >
                  Clear Piece
                </button>
              </div>
            </div>
          </div>
        ) : (
          <div className="py-4 text-center">
            <p className="font-editorial text-3xl leading-tight">
              Paste Any Clothing Photo
            </p>
            <p
              className="text-xs mt-2 max-w-sm mx-auto leading-relaxed"
              style={{ color: 'var(--ink-secondary)' }}
            >
              Right-click Copy Image on Google Images and press Cmd/Ctrl + V anywhere here, drop a file, or pick from the wardrobe below.
            </p>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="mt-4 min-h-11 px-1 text-[11px] uppercase tracking-[0.14em] font-semibold underline underline-offset-4"
              style={{ color: 'var(--ink-primary)' }}
            >
              Browse Local Garment File
            </button>
          </div>
        )}
      </div>

      {/* Sharp Rectangular URL Form (Thebe Magugu editorial input pattern) */}
      <form onSubmit={handleUrlSubmit} className="space-y-2">
        <label
          htmlFor="garment-url-input"
          className="block text-[11px] uppercase tracking-[0.14em] font-semibold"
          style={{ color: 'var(--ink-primary)' }}
        >
          Paste Google Image Address
        </label>
        <div className="flex flex-col sm:flex-row gap-2">
          <input
            id="garment-url-input"
            type="url"
            data-paste-url-input="true"
            value={urlInput}
            onChange={(e) => setUrlInput(e.target.value)}
            placeholder="https://..."
            className="flex-1 min-w-0 min-h-11 px-3.5 border rounded-none text-xs"
            style={{
              backgroundColor: 'var(--bg-canvas)',
              borderColor: 'var(--border-hairline)',
              color: 'var(--ink-primary)',
            }}
          />
          <button
            type="submit"
            disabled={!urlInput.trim() || loadingGarment}
            className="min-h-11 px-6 border rounded-none text-[11px] uppercase tracking-[0.14em] font-semibold disabled:opacity-40 transition-colors hover:border-[var(--border-strong)]"
            style={{
              backgroundColor: 'var(--bg-canvas)',
              borderColor: 'var(--border-strong)',
              color: 'var(--ink-primary)',
            }}
          >
            Load URL
          </button>
        </div>
      </form>

      {garmentError && (
        <p
          role="alert"
          className="text-xs border px-3.5 py-2.5 leading-relaxed"
          style={{
            backgroundColor: 'var(--status-err-bg)',
            borderColor: 'var(--border-hairline)',
            color: 'var(--status-err-ink)',
          }}
        >
          {garmentError}
        </p>
      )}

      {/* Garment Silhouette Cut Tabs (Underlined Editorial Index, no pills) */}
      <fieldset
        className="pt-4 border-t"
        style={{ borderColor: 'var(--border-hairline)' }}
      >
        <legend
          className="text-[11px] uppercase tracking-[0.14em] font-semibold mb-2"
          style={{ color: 'var(--ink-primary)' }}
        >
          Silhouette Cut
        </legend>
        <div className="flex flex-wrap gap-x-5 gap-y-1">
          {CATEGORIES.map((cat) => {
            const selected = category === cat.id
            return (
              <button
                key={cat.id}
                type="button"
                aria-pressed={selected}
                onClick={() => onCategoryChange(cat.id)}
                className="min-h-11 text-[11px] uppercase tracking-[0.14em] font-semibold border-b-2 transition-colors"
                style={{
                  borderColor: selected ? 'var(--accent)' : 'transparent',
                  color: selected ? 'var(--ink-primary)' : 'var(--ink-muted)',
                }}
              >
                {cat.label}
              </button>
            )
          })}
        </div>
      </fieldset>

      {/* Tailoring Fit Note */}
      <div>
        <label
          htmlFor="tailoring-note-input"
          className="block text-[11px] uppercase tracking-[0.14em] font-semibold mb-2"
          style={{ color: 'var(--ink-primary)' }}
        >
          Tailoring Note (Optional)
        </label>
        <input
          id="tailoring-note-input"
          type="text"
          value={customInstruction}
          onChange={(e) => onCustomInstructionChange(e.target.value)}
          placeholder="Relaxed drape, collar open, sleeves pushed up"
          className="w-full min-h-11 px-3.5 border rounded-none text-xs"
          style={{
            backgroundColor: 'var(--bg-canvas)',
            borderColor: 'var(--border-hairline)',
            color: 'var(--ink-primary)',
          }}
        />
      </div>
    </section>
  )
}
