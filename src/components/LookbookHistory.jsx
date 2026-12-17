export default function LookbookHistory({ items, activeId, onSelect, onClear }) {
  return (
    <section
      id="lookbook"
      aria-labelledby="lookbook-heading"
      className="mt-16 pt-10 border-t scroll-mt-6"
      style={{ borderColor: 'var(--border-hairline)' }}
    >
      <div className="flex flex-wrap items-end justify-between gap-4 mb-6">
        <div>
          <p
            className="text-[11px] uppercase tracking-[0.16em] font-medium mb-1"
            style={{ color: 'var(--ink-muted)' }}
          >
            04 / Archive
          </p>
          <h2 id="lookbook-heading" className="font-editorial text-3xl sm:text-4xl leading-none">
            Session Lookbook {items.length > 0 ? <span className="italic">({items.length})</span> : ''}
          </h2>
        </div>

        {items.length > 0 && (
          <button
            type="button"
            onClick={onClear}
            className="min-h-11 text-[11px] uppercase tracking-[0.14em] font-medium underline underline-offset-4"
            style={{ color: 'var(--ink-secondary)' }}
          >
            Clear Looks
          </button>
        )}
      </div>

      {items.length === 0 ? (
        <div
          className="border-t border-b py-8 text-xs leading-relaxed"
          style={{
            borderColor: 'var(--border-hairline)',
            color: 'var(--ink-secondary)',
          }}
        >
          Your session lookbook is currently empty. Every fitted portrait is archived here so you can compare silhouettes side by side.
        </div>
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-5">
          {items.map((entry) => {
            const isSelected = entry.id === activeId
            return (
              <button
                key={entry.id}
                type="button"
                aria-pressed={isSelected}
                onClick={() => onSelect(entry)}
                className="group text-left rounded-none"
              >
                <div
                  className="relative aspect-[3/4] overflow-hidden border-b-2"
                  style={{
                    backgroundColor: 'var(--bg-stone)',
                    borderColor: isSelected ? 'var(--accent)' : 'transparent',
                  }}
                >
                  <img
                    src={entry.resultDataUrl}
                    alt={`Saved portrait wearing ${entry.garmentName}`}
                    width="360"
                    height="480"
                    loading="lazy"
                    className="w-full h-full object-cover"
                  />
                  <img
                    src={entry.garmentDataUrl}
                    alt=""
                    width="64"
                    height="64"
                    loading="lazy"
                    className="absolute bottom-2 right-2 w-10 h-10 aspect-square object-contain bg-white p-1"
                  />
                </div>
                <div className="pt-2.5 min-h-11">
                  <p className="text-xs uppercase tracking-[0.06em] font-semibold truncate group-hover:underline underline-offset-4">
                    {entry.garmentName}
                  </p>
                  <p
                    className="text-[11px] uppercase tracking-[0.12em] mt-0.5"
                    style={{ color: isSelected ? 'var(--accent)' : 'var(--ink-muted)' }}
                  >
                    {isSelected
                      ? entry.videoDataUrl
                        ? 'Viewing Video'
                        : 'Viewing'
                      : entry.videoDataUrl
                        ? 'Open Video'
                        : 'Open Look'}
                  </p>
                </div>
              </button>
            )
          })}
        </div>
      )}
    </section>
  )
}
