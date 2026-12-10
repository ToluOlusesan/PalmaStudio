import { useEffect, useState } from 'react'
import { motion } from 'framer-motion'
import { Check, DownloadSimple } from '@phosphor-icons/react'
import { extractVibePalette } from '../../utils/colourExtract.js'

// Palettes are cached per source set: reading pixels means decoding the image
// onto a canvas, which mustn't rerun every time the same picture is clicked.
// A small LRU (keys can be whole data URLs), and a failed read isn't kept, so
// a picture that couldn't load yet gets another try on its next click.
const cache = new Map()
const CACHE_MAX = 40
const loadImg = (src) =>
  new Promise((res) => {
    const img = new Image()
    img.crossOrigin = 'anonymous'
    img.onload = () => res(img)
    img.onerror = () => res(null)
    img.src = src
  })
function paletteFor(srcs) {
  const key = srcs.join('|')
  const hit = cache.get(key)
  if (hit) {
    cache.delete(key) // re-insert: most recently used goes last
    cache.set(key, hit)
    return hit
  }
  const p = Promise.all(srcs.map(loadImg)).then((imgs) => {
    const ok = imgs.filter(Boolean)
    const out = ok.length ? extractVibePalette(ok, 6) : []
    if (!out.length) cache.delete(key)
    return out
  })
  cache.set(key, p)
  while (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value)
  return p
}

// The palette of whatever picture (or frame) is selected, floating just under
// it in screen space. Click a colour to drop it on the board as a swatch (it
// joins a row beneath the picture); the last button saves the whole row. The
// picture stays selected, so you can keep clicking colours.
export default function ImagePalette({ srcs, box, panX, panY, zoom, viewH, offset = 0, flipOffset = 0, saved, onSave, onSaveAll }) {
  const key = srcs.join('|')
  const [colours, setColours] = useState(null)
  useEffect(() => {
    let live = true
    setColours(null)
    paletteFor(srcs).then((c) => live && setColours(c))
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
  if (!colours?.length) return null

  const cx = panX + ((box.minX + box.maxX) / 2) * zoom
  const below = panY + box.maxY * zoom + 12 + offset
  // Near the bottom of the board (where the dock floats) flip above the box,
  // clearing whatever chrome sits on its top edge (`flipOffset`). If even that
  // would push it off the top, stay below and let it sit over the dock area.
  const above = panY + box.minY * zoom - 12 - flipOffset
  const flip = below > viewH - 120 && above > 48
  const y = flip ? above : below
  const savedSet = new Set(saved.map((h) => h.toLowerCase()))

  return (
    <div
      className="absolute z-30"
      style={{ left: cx, top: y, transform: `translate(-50%, ${flip ? '-100%' : '0'})` }}
      onMouseDown={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
    >
      <motion.div
        key={key}
        className="glass-bar flex items-center gap-1.5 rounded-full pl-1.5 pr-1 py-1"
        initial={{ opacity: 0, y: flip ? 6 : -6, scale: 0.94 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ type: 'spring', stiffness: 520, damping: 32 }}
      >
        {colours.map((hex, i) => {
          const on = savedSet.has(hex.toLowerCase())
          return (
            <motion.button
              key={hex}
              title={on ? `${hex.toUpperCase()} · saved` : `${hex.toUpperCase()} · click to save`}
              aria-label={`Save ${hex} as a swatch`}
              onClick={() => onSave(hex)}
              className="grid place-items-center w-6 h-6 rounded-full"
              style={{ background: hex, boxShadow: 'inset 0 0 0 1px rgba(0,0,0,0.14)' }}
              initial={{ scale: 0, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              whileHover={{ scale: 1.18 }}
              whileTap={{ scale: 0.9 }}
              transition={{ type: 'spring', stiffness: 600, damping: 26, delay: 0.03 * i }}
            >
              {on && <Check size={12} weight="bold" className="text-white" style={{ filter: 'drop-shadow(0 1px 1px rgba(0,0,0,0.45))' }} />}
            </motion.button>
          )
        })}
        <span className="w-px h-4 mx-0.5 bg-[var(--border-2)]" />
        <button
          onClick={() => onSaveAll(colours)}
          title="Save the whole palette as swatches"
          aria-label="Save the whole palette as swatches"
          className="grid place-items-center w-6 h-6 rounded-full text-ink-2 hover:text-ink hover:bg-[var(--sand-hover)] transition-colors"
        >
          <DownloadSimple size={14} />
        </button>
      </motion.div>
    </div>
  )
}
