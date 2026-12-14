import { useState } from 'react'
import { SAMPLE_GARMENTS } from '../data/sampleClothes'
import { normalizeImageDataUrl } from '../utils/imageUtils'

export default function StudioRack({ activePresetId, onSelectGarment }) {
  const [loadingId, setLoadingId] = useState(null)
  const [rackError, setRackError] = useState('')

  const handlePick = async (sample) => {
    setLoadingId(sample.id)
    setRackError('')
    try {
      const normalized = await normalizeImageDataUrl(sample.imageUrl, 'image/jpeg')
      onSelectGarment(
        {
          dataUrl: normalized,
          name: sample.name,
          presetId: sample.id,
        },
        sample.category,
      )
    } catch (err) {
      setRackError(err?.message || 'Could not load wardrobe piece.')
    } finally {
      setLoadingId(null)
    }
  }

  return (
    <section
      id="studio-rack"
      aria-labelledby="studio-rack-heading"
      className="mt-16 pt-10 border-t scroll-mt-6"
      style={{ borderColor: 'var(--border-hairline)' }}
    >
      <div className="flex flex-wrap items-end justify-between gap-4 mb-6">
        <div>
          <p
            className="text-[11px] uppercase tracking-[0.16em] font-medium mb-1"
            style={{ color: 'var(--ink-muted)' }}
          >
            03 / Curated Wardrobe
          </p>
          <h2 id="studio-rack-heading" className="font-editorial text-3xl sm:text-4xl leading-none">
            Studio Lookbook Pieces
          </h2>
        </div>

        <p className="text-xs" style={{ color: 'var(--ink-secondary)' }}>
          Select any piece to load it onto the fitting ticket
        </p>
      </div>

      {rackError && (
        <p
          role="alert"
          className="mb-4 text-xs border px-3.5 py-2.5"
          style={{
            backgroundColor: 'var(--status-err-bg)',
            borderColor: 'var(--border-hairline)',
            color: 'var(--status-err-ink)',
          }}
        >
          {rackError}
        </p>
      )}

      {/* 4-Column Sharp Editorial Catalog Grid on Warm Stone */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-5">
        {SAMPLE_GARMENTS.map((sample) => {
          const isSelected = activePresetId === sample.id
          const isLoading = loadingId === sample.id

          return (
            <button
              key={sample.id}
              type="button"
              aria-pressed={isSelected}
              onClick={() => handlePick(sample)}
              className="group text-left rounded-none transition-opacity"
            >
              <div
                className="relative aspect-[3/4] w-full flex items-center justify-center p-6 overflow-hidden border-b-2 transition-colors"
                style={{
                  backgroundColor: '#f3f1ed',
                  borderColor: isSelected ? 'var(--accent)' : 'transparent',
                }}
              >
                <img
                  src={sample.imageUrl}
                  alt={sample.name}
                  width="512"
                  height="512"
                  className="w-full h-full object-contain mix-blend-multiply"
                />
                {isLoading && (
                  <span
                    className="absolute inset-x-0 bottom-3 text-center text-[11px] uppercase tracking-[0.14em] font-medium"
                    style={{ color: '#111111' }}
                  >
                    Loading...
                  </span>
                )}
              </div>

              <div className="pt-3 flex items-baseline justify-between gap-2 min-h-11">
                <div>
                  <span
                    className="block text-xs uppercase tracking-[0.08em] font-semibold group-hover:underline underline-offset-4"
                    style={{ color: 'var(--ink-primary)' }}
                  >
                    {sample.name}
                  </span>
                  <span
                    className="block text-[11px] uppercase tracking-[0.12em] mt-0.5"
                    style={{ color: isSelected ? 'var(--accent)' : 'var(--ink-muted)' }}
                  >
                    {isSelected ? 'Selected for Fitting' : sample.tag}
                  </span>
                </div>
              </div>
            </button>
          )
        })}
      </div>
    </section>
  )
}
