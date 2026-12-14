import { useEffect, useState } from 'react'

export default function Header({
  apiKey,
  hfToken,
  decartKey,
  hasEnvKey,
  hasEnvHfToken,
  hasEnvDecartKey,
  onSaveKeys,
  selectedModel,
  onSelectModel,
  autoTryOn,
  onToggleAutoTryOn,
  theme,
  onToggleTheme,
  keysModalRequestCount,
}) {
  const [modalOpen, setModalOpen] = useState(false)
  const [draftKey, setDraftKey] = useState(apiKey || '')
  const [draftHfToken, setDraftHfToken] = useState(hfToken || '')
  const [draftDecartKey, setDraftDecartKey] = useState(decartKey || '')

  const keyConfigured = Boolean((apiKey && apiKey.trim()) || hasEnvKey)
  const hfConfigured = Boolean((hfToken && hfToken.trim()) || hasEnvHfToken)
  const decartConfigured = Boolean((decartKey && decartKey.trim()) || hasEnvDecartKey)

  useEffect(() => {
    if (keysModalRequestCount > 0) {
      setDraftKey(apiKey || '')
      setDraftHfToken(hfToken || '')
      setDraftDecartKey(decartKey || '')
      setModalOpen(true)
    }
  }, [apiKey, decartKey, hfToken, keysModalRequestCount])

  useEffect(() => {
    if (!modalOpen) return
    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        setModalOpen(false)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [modalOpen])

  const handleSave = (e) => {
    e.preventDefault()
    onSaveKeys({
      geminiKey: draftKey.trim(),
      hfToken: draftHfToken.trim(),
      decartKey: draftDecartKey.trim(),
    })
    setModalOpen(false)
  }

  return (
    <>
      <header
        className="border-b"
        style={{
          backgroundColor: 'var(--bg-canvas)',
          borderColor: 'var(--border-hairline)',
        }}
      >
        <div className="mx-auto max-w-[1380px] px-4 sm:px-8 py-3.5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
          {/* Masthead + Section Navigation */}
          <div className="flex flex-wrap items-center justify-between gap-4 lg:gap-7 shrink-0">
            <a
              href="#mirror-stage"
              className="inline-flex items-baseline gap-2.5 min-h-11 py-1.5 shrink-0"
            >
              <span className="font-editorial text-3xl tracking-[0.06em] uppercase leading-none font-medium">
                FITMIRROR
              </span>
              <span
                className="font-editorial italic text-base leading-none hidden xl:inline"
                style={{ color: 'var(--ink-muted)' }}
              >
                Atelier
              </span>
            </a>

            <nav aria-label="Primary sections" className="flex items-center gap-1 sm:gap-2">
              <a
                href="#mirror-stage"
                className="min-h-11 inline-flex items-center px-2 text-[11px] uppercase tracking-[0.14em] font-medium hover:underline underline-offset-4"
                style={{ color: 'var(--ink-primary)' }}
              >
                Mirror
              </a>
              <a
                href="#studio-rack"
                className="min-h-11 inline-flex items-center px-2 text-[11px] uppercase tracking-[0.14em] font-medium hover:underline underline-offset-4"
                style={{ color: 'var(--ink-primary)' }}
              >
                Wardrobe
              </a>
              <a
                href="#lookbook"
                className="min-h-11 inline-flex items-center px-2 text-[11px] uppercase tracking-[0.14em] font-medium hover:underline underline-offset-4"
                style={{ color: 'var(--ink-primary)' }}
              >
                Lookbook
              </a>
            </nav>
          </div>

          {/* Utility Strip (single row on desktop, clean 2-col wrap on mobile) */}
          <div className="flex flex-wrap lg:flex-nowrap items-center gap-2 shrink-0">
            <div className="flex items-center gap-2">
              <label
                htmlFor="tryon-engine-select"
                className="sr-only"
              >
                Virtual Try-On Engine
              </label>
              <select
                id="tryon-engine-select"
                value={selectedModel}
                onChange={(e) => onSelectModel(e.target.value)}
                className="px-3 py-[13px] leading-4 border text-xs font-medium rounded-none transition-colors hover:border-[var(--border-strong)]"
                style={{
                  backgroundColor: 'var(--bg-canvas)',
                  borderColor: 'var(--border-hairline)',
                  color: 'var(--ink-primary)',
                }}
              >
                <option value="neural-vton">Neural VTON (Free)</option>
                <option value="auto">Auto (Gemini + VTON)</option>
                <option value="gemini-nano-banana-3">Nano Banana 3 (Paid)</option>
                <option value="gemini-3.1-flash-image">Gemini 3.1 Image (Paid)</option>
              </select>
            </div>

            <button
              type="button"
              role="switch"
              aria-checked={autoTryOn}
              onClick={onToggleAutoTryOn}
              className="h-11 px-3 border rounded-none text-[11px] uppercase tracking-[0.11em] font-medium inline-flex items-center gap-2 transition-colors hover:border-[var(--border-strong)] whitespace-nowrap"
              style={{
                backgroundColor: autoTryOn ? 'var(--accent-tint)' : 'var(--bg-canvas)',
                borderColor: autoTryOn ? 'var(--accent)' : 'var(--border-hairline)',
                color: 'var(--ink-primary)',
              }}
            >
              <span
                aria-hidden="true"
                className="w-2 h-2 shrink-0"
                style={{
                  backgroundColor: autoTryOn ? 'var(--accent)' : 'var(--border-hairline)',
                }}
              />
              Auto-Fit: {autoTryOn ? 'On' : 'Off'}
            </button>

            <button
              type="button"
              onClick={onToggleTheme}
              aria-pressed={theme === 'dark'}
              className="h-11 px-3 border rounded-none text-[11px] uppercase tracking-[0.11em] font-medium inline-flex items-center gap-2 transition-colors hover:border-[var(--border-strong)] whitespace-nowrap"
              style={{
                backgroundColor: 'var(--bg-canvas)',
                borderColor: 'var(--border-hairline)',
                color: 'var(--ink-primary)',
              }}
            >
              {theme === 'dark' ? 'Gallery Light' : 'Obsidian Dark'}
            </button>

            <button
              type="button"
              onClick={() => {
                setDraftKey(apiKey || '')
                setDraftHfToken(hfToken || '')
                setDraftDecartKey(decartKey || '')
                setModalOpen(true)
              }}
              className="h-11 px-3 border rounded-none text-[11px] uppercase tracking-[0.11em] font-semibold transition-colors hover:border-[var(--border-strong)] whitespace-nowrap"
              style={{
                backgroundColor: keyConfigured ? 'var(--status-ok-bg)' : 'var(--status-warn-bg)',
                borderColor: 'var(--border-hairline)',
                color: keyConfigured ? 'var(--status-ok-ink)' : 'var(--status-warn-ink)',
              }}
            >
              {keyConfigured
                ? `Keys (${[
                    'Gemini',
                    hfConfigured ? 'HF' : null,
                    decartConfigured ? 'Decart' : null,
                  ]
                    .filter(Boolean)
                    .join(' + ')})`
                : 'Set Keys'}
            </button>
          </div>
        </div>
      </header>

      {modalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ backgroundColor: 'rgba(17, 17, 17, 0.75)' }}
          onClick={(e) => {
            if (e.target === e.currentTarget) setModalOpen(false)
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="api-keys-dialog-title"
            className="w-full max-w-md border rounded-none p-7"
            style={{
              backgroundColor: 'var(--bg-canvas)',
              borderColor: 'var(--border-strong)',
              color: 'var(--ink-primary)',
            }}
          >
            <div className="flex items-start justify-between gap-4 mb-5">
              <div>
                <p
                  className="text-[11px] uppercase tracking-[0.14em]"
                  style={{ color: 'var(--ink-muted)' }}
                >
                  Studio Credentials
                </p>
                <h2 id="api-keys-dialog-title" className="font-editorial text-3xl leading-none mt-1">
                  API Access
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                aria-label="Close API credentials dialog"
                className="min-h-11 min-w-11 border rounded-none inline-flex items-center justify-center hover:border-[var(--border-strong)]"
                style={{
                  borderColor: 'var(--border-hairline)',
                  color: 'var(--ink-primary)',
                }}
              >
                <svg
                  aria-hidden="true"
                  width="16"
                  height="16"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.75"
                >
                  <path d="M18 6L6 18M6 6l12 12" />
                </svg>
              </button>
            </div>

            <form onSubmit={handleSave} className="space-y-5">
              <div>
                <div className="flex items-center justify-between gap-2 mb-2">
                  <label
                    htmlFor="gemini-key-input"
                    className="text-[11px] uppercase tracking-[0.12em] font-semibold"
                  >
                    Gemini API Key
                  </label>
                  <a
                    href="https://aistudio.google.com/apikey"
                    target="_blank"
                    rel="noreferrer"
                    className="text-xs underline underline-offset-4"
                    style={{ color: 'var(--accent)' }}
                  >
                    Google AI Studio
                  </a>
                </div>
                <input
                  id="gemini-key-input"
                  type="password"
                  value={draftKey}
                  onChange={(e) => setDraftKey(e.target.value)}
                  placeholder={hasEnvKey ? 'Loaded from .env (optional override)' : 'AIzaSy...'}
                  className="w-full min-h-11 px-3.5 border rounded-none text-sm"
                  style={{
                    backgroundColor: 'var(--bg-stone)',
                    borderColor: 'var(--border-hairline)',
                    color: 'var(--ink-primary)',
                  }}
                />
              </div>

              <div
                className="pt-4 border-t"
                style={{ borderColor: 'var(--border-hairline)' }}
              >
                <div className="flex items-center justify-between gap-2 mb-2">
                  <label
                    htmlFor="hf-token-input"
                    className="text-[11px] uppercase tracking-[0.12em] font-semibold"
                  >
                    Hugging Face Read Token
                  </label>
                  <a
                    href="https://huggingface.co/settings/tokens"
                    target="_blank"
                    rel="noreferrer"
                    className="text-xs underline underline-offset-4"
                    style={{ color: 'var(--accent)' }}
                  >
                    Get Free Token
                  </a>
                </div>
                <input
                  id="hf-token-input"
                  type="password"
                  value={draftHfToken}
                  onChange={(e) => setDraftHfToken(e.target.value)}
                  placeholder={
                    hasEnvHfToken
                      ? 'Loaded from .env (optional override)'
                      : 'hf_... (optional, increases daily GPU quota)'
                  }
                  className="w-full min-h-11 px-3.5 border rounded-none text-sm"
                  style={{
                    backgroundColor: 'var(--bg-stone)',
                    borderColor: 'var(--border-hairline)',
                    color: 'var(--ink-primary)',
                  }}
                />
                <p
                  className="text-xs mt-2 leading-relaxed"
                  style={{ color: 'var(--ink-secondary)' }}
                >
                  Adding a free Read token unlocks additional daily ZeroGPU synthesis minutes for neural garment fitting.
                </p>
              </div>

              <div
                className="pt-4 border-t"
                style={{ borderColor: 'var(--border-hairline)' }}
              >
                <div className="flex items-center justify-between gap-2 mb-2">
                  <label
                    htmlFor="decart-key-input"
                    className="text-[11px] uppercase tracking-[0.12em] font-semibold"
                  >
                    Decart Realtime Video Key (Live Neural Video)
                  </label>
                  <a
                    href="https://platform.decart.ai"
                    target="_blank"
                    rel="noreferrer"
                    className="text-xs underline underline-offset-4"
                    style={{ color: 'var(--accent)' }}
                  >
                    Decart Platform
                  </a>
                </div>
                <input
                  id="decart-key-input"
                  type="password"
                  value={draftDecartKey}
                  onChange={(e) => setDraftDecartKey(e.target.value)}
                  placeholder={
                    hasEnvDecartKey
                      ? 'Loaded from .env (optional override)'
                      : 'Optional: enables 25fps generative Lucy VTON video'
                  }
                  className="w-full min-h-11 px-3.5 border rounded-none text-sm"
                  style={{
                    backgroundColor: 'var(--bg-stone)',
                    borderColor: 'var(--border-hairline)',
                    color: 'var(--ink-primary)',
                  }}
                />
                <p
                  className="text-xs mt-2 leading-relaxed"
                  style={{ color: 'var(--ink-secondary)' }}
                >
                  Unlocks real-time WebRTC generative video (Lucy VTON) where your actual clothing is replaced live as you move.
                </p>
              </div>

              <div className="flex items-center justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="min-h-11 px-4 text-xs uppercase tracking-[0.12em] underline underline-offset-4"
                  style={{ color: 'var(--ink-secondary)' }}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="min-h-11 px-6 rounded-none text-xs uppercase tracking-[0.14em] font-semibold transition-colors"
                  style={{
                    backgroundColor: 'var(--ink-primary)',
                    color: 'var(--bg-canvas)',
                  }}
                >
                  Save Keys
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </>
  )
}
