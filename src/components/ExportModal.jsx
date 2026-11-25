import { useEffect, useMemo, useRef, useState } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { X, CaretDown, Check, Sun, Moon } from '@phosphor-icons/react'
import { useSessionStore } from '../store/sessionStore.js'
import { framesAsZones } from '../utils/framesAsZones.js'
import { useStoryboardStore } from '../store/storyboardStore.js'
import { saveDataUrl } from '../utils/platform.js'
import { useSettingsStore } from '../store/settingsStore.js'
import { exportBoardImage, boardToPdfDataUri, exportFramesImage, framesToPdfDataUri } from '../utils/captureBoard.js'
import { processBriefPdf } from '../utils/focusExport.js'

// Unified export. A dropdown picks the target (Board / Frames /
// Process Brief); the controls beneath adapt to it. Nothing is gated or graded —
// every target is always selectable and exports whatever exists (an empty
// section simply doesn't appear in the output). Board and Frames render exactly
// as the canvas draws them (frames, labels, links); every target takes a
// light/dark output theme, defaulting to the app's current one.
const TARGETS = [
  { key: 'board', title: 'Board', sub: 'The whole canvas, as it looks' },
  { key: 'frames', title: 'Frames', sub: 'Chosen frames · one PDF page each' },
  { key: 'brief', title: 'Process Brief', sub: 'Frames, then the Storyboard and Notes' },
]

export default function ExportModal({ open, onClose, context }) {
  // Pre-select the Board, or the Brief when opened from the Storyboard.
  const [sel, setSel] = useState(context === 'storyboard' ? 'brief' : 'board')
  const [format, setFormat] = useState('png')
  const [scale, setScale] = useState(2)
  const darkMode = useSettingsStore((s) => s.darkMode)
  const appTheme = darkMode ? 'dark' : 'light'
  const [briefTheme, setBriefTheme] = useState('light')
  const [boardTheme, setBoardTheme] = useState(appTheme)
  const [busy, setBusy] = useState(false)
  const [ddOpen, setDdOpen] = useState(false)
  const [includeBoard, setIncludeBoard] = useState(false)
  const [includeStoryboard, setIncludeStoryboard] = useState(true)
  const [includeNotes, setIncludeNotes] = useState(true)
  const [previewUrl, setPreviewUrl] = useState(null)
  const [error, setError] = useState(null)
  const ddRef = useRef(null)

  // Which frames to include (default all) — lets you export just the frame(s)
  // you want to share instead of the whole board every time.
  const panels = useStoryboardStore((s) => s.panels)
  const session = useSessionStore((s) => s.session)
  const boardList = session?.modules?.dumpboard?.items
  const frames = useMemo(() => framesAsZones(boardList).zones, [boardList])
  const hasNotes = !!session?.modules?.scratchpad?.content?.trim()
  const hasBoard = !!session?.modules?.dumpboard?.items?.length
  const [frameSel, setFrameSel] = useState(() => new Set())

  useEffect(() => {
    if (!open) return
    useSessionStore.getState().flush()
    setSel(context === 'storyboard' ? 'brief' : 'board')
    setFormat('png')
    setScale(2)
    setBriefTheme(useSettingsStore.getState().darkMode ? 'dark' : 'light')
    setBoardTheme(useSettingsStore.getState().darkMode ? 'dark' : 'light')
    setIncludeBoard(false)
    setIncludeStoryboard(true)
    setIncludeNotes(true)
    setPreviewUrl(null)
    setError(null)
    setDdOpen(false)
    setFrameSel(new Set(framesAsZones(useSessionStore.getState().session?.modules?.dumpboard?.items).zones.map((f) => f.id)))
  }, [open, context])

  useEffect(() => () => { if (previewUrl) URL.revokeObjectURL(previewUrl) }, [previewUrl])

  const toggleFrame = (id) =>
    setFrameSel((prev) => {
      const next = new Set(prev)
      next.has(id) ? next.delete(id) : next.add(id)
      return next
    })
  const allFramesOn = frames.length > 0 && frames.every((f) => frameSel.has(f.id))
  const toggleAllFrames = () =>
    setFrameSel(allFramesOn ? new Set() : new Set(frames.map((f) => f.id)))

  useEffect(() => {
    if (!open) return
    const onKey = (e) => {
      if (e.key !== 'Escape') return
      if (previewUrl) setPreviewUrl(null)
      else onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose, previewUrl])

  // Close the target dropdown on any pointer-down outside it.
  useEffect(() => {
    if (!ddOpen) return
    const onDown = (e) => {
      if (!ddRef.current?.contains(e.target)) setDdOpen(false)
    }
    document.addEventListener('pointerdown', onDown, true)
    return () => document.removeEventListener('pointerdown', onDown, true)
  }, [ddOpen])

  const isBrief = sel === 'brief'
  const target = TARGETS.find((t) => t.key === sel) || TARGETS[0]

  const makeBrief = async () => {
    useSessionStore.getState().flush()
    const sess = useSessionStore.getState().session
    const fs = framesAsZones(sess?.modules?.dumpboard?.items)
    const story = useStoryboardStore.getState()
    return processBriefPdf({
      projectName: sess?.name || 'Untitled',
      boardItems: sess?.modules?.dumpboard?.items || [],
      boardEdges: sess?.modules?.dumpboard?.edges || [],
      zones: fs.zones,
      placed: fs.placed,
      queue: fs.queue,
      notes: fs.notes,
      storyboard: { aspect: story.aspect, panels: story.panels },
      scratchpad: sess?.modules?.scratchpad?.content || '',
      includeBoard,
      includeStoryboard,
      includeNotes,
      theme: briefTheme,
    })
  }

  const previewBrief = async () => {
    setBusy(true)
    try {
      const uri = await makeBrief()
      if (!uri) return
      const blob = await (await fetch(uri)).blob()
      setPreviewUrl(URL.createObjectURL(blob))
    } finally {
      setBusy(false)
    }
  }

  const run = async () => {
    setBusy(true)
    setError(null)
    try {
      useSessionStore.getState().flush()
      const sess = useSessionStore.getState().session
      const boardItems = sess?.modules?.dumpboard?.items || []
      const boardEdges = sess?.modules?.dumpboard?.edges || []
      const base = fileBase(sess?.name)
      const opts = { theme: boardTheme }
      const PDF = [{ name: 'PDF', extensions: ['pdf'] }]
      const PNG = [{ name: 'PNG Image', extensions: ['png'] }]
      let out = null
      let saved = null

      if (sel === 'board') {
        out = format === 'pdf'
          ? await boardToPdfDataUri(boardItems, boardEdges, scale, opts)
          : await exportBoardImage(boardItems, boardEdges, scale, opts)
        if (out) saved = await saveDataUrl(`${base}-board.${format}`, out, format === 'pdf' ? PDF : PNG)
      } else if (sel === 'frames') {
        // Only the chosen frames, in board order.
        const picked = frames.filter((f) => frameSel.has(f.id)).map((f) => f.id)
        out = format === 'pdf'
          ? await framesToPdfDataUri(boardItems, boardEdges, picked, scale, opts)
          : await exportFramesImage(boardItems, boardEdges, picked, scale, opts)
        if (out) saved = await saveDataUrl(`${base}-frames.${format}`, out, format === 'pdf' ? PDF : PNG)
      } else {
        out = await makeBrief()
        if (out) saved = await saveDataUrl(`${base}-process-brief.pdf`, out, PDF)
      }
      // Nothing drawable (or the render failed) used to close the dialog as if
      // it had worked. Say so instead; a cancelled Save dialog just stays open.
      if (!out) {
        setError(sel === 'frames' ? 'Those frames have nothing to draw yet.' : 'Nothing to export yet — add some references first.')
        return
      }
      if (saved) onClose()
    } catch (err) {
      console.error('[export]', err)
      setError('Export failed. Try 1× or PNG, or a smaller selection.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          className="fixed inset-0 z-[80] flex items-center justify-center p-6"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.15, ease: 'easeOut' }}
        >
          <div className="absolute inset-0" style={{ background: 'rgba(10,10,10,0.2)', backdropFilter: 'blur(4px)', WebkitBackdropFilter: 'blur(4px)' }} onClick={onClose} />
          <motion.div
            className="relative w-full max-w-[400px] rounded-[14px] border-[0.5px]"
            style={{ borderColor: 'var(--border-2)', background: 'var(--surface-modal)' }}
            initial={{ opacity: 0, scale: 0.97 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.97 }}
            transition={{ duration: 0.15, ease: [0.25, 0, 0, 1] }}
          >
            <div className="flex items-center justify-between px-5 pt-4 pb-3 border-b-[0.5px]" style={{ borderColor: 'var(--border)' }}>
              <h2 className="font-serif text-[18px] text-ink leading-none">Export</h2>
              <button onClick={onClose} aria-label="Close" className="text-ink-3 hover:text-ink transition-colors -mr-1 p-1">
                <X size={15} />
              </button>
            </div>

            <div className="px-5 py-4 flex flex-col gap-4">
              {/* Target dropdown */}
              <div className="flex flex-col gap-1.5">
                <label className="text-[10px] uppercase tracking-[0.1em] text-ink-3 font-semibold">What to export</label>
                <div className="relative" ref={ddRef}>
                  <button
                    onClick={() => setDdOpen((v) => !v)}
                    aria-haspopup="listbox"
                    aria-expanded={ddOpen}
                    className="w-full flex items-center gap-2.5 text-left rounded-lg px-3 py-2.5 border-[0.5px] bg-surface-2 hover:bg-[var(--sand-hover)] transition-colors"
                    style={{ borderColor: 'var(--border-2)' }}
                  >
                    <span className="min-w-0">
                      <span className="block text-[13px] text-ink leading-tight">{target.title}</span>
                      <span className="block text-[11px] text-ink-3 leading-tight">{target.sub}</span>
                    </span>
                    <CaretDown size={14} className={`ml-auto text-ink-3 transition-transform ${ddOpen ? 'rotate-180' : ''}`} />
                  </button>

                  {ddOpen && (
                    <div
                      role="listbox"
                      className="pop-in absolute top-[calc(100%+6px)] left-0 right-0 z-20 rounded-[10px] border-[0.5px] p-1.5 flex flex-col gap-0.5"
                      style={{ borderColor: 'var(--border-2)', background: 'var(--surface-modal)', boxShadow: 'var(--shadow-lifted)' }}
                    >
                      {TARGETS.map((t) => (
                        <button
                          key={t.key}
                          role="option"
                          aria-selected={t.key === sel}
                          onClick={() => {
                            setSel(t.key)
                            setDdOpen(false)
                          }}
                          className="flex items-center gap-2.5 text-left rounded-md px-2.5 py-2 hover:bg-[var(--sand-hover)] transition-colors"
                        >
                          <span className="w-3.5 shrink-0 text-ink">
                            {t.key === sel && <Check size={14} weight="bold" />}
                          </span>
                          <span className="min-w-0">
                            <span className="block text-[13px] text-ink leading-tight">{t.title}</span>
                            <span className="block text-[11px] text-ink-3 leading-tight">{t.sub}</span>
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {/* Controls — adapt to the target */}
              {isBrief ? (
                <div className="flex items-end gap-5">
                  <div className="flex flex-col gap-1.5">
                    <span className="text-[10px] uppercase tracking-[0.1em] text-ink-3 font-semibold">Format</span>
                    <span className="inline-flex items-center h-[30px] px-3 text-[12px] text-ink-2 rounded-md border-[0.5px] bg-surface-2" style={{ borderColor: 'var(--border-2)' }}>
                      PDF
                    </span>
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <span className="text-[10px] uppercase tracking-[0.1em] text-ink-3 font-semibold">Output theme</span>
                    <Seg
                      options={[
                        ['light', <span key="l" className="inline-flex items-center gap-1.5"><Sun size={13} /> Light</span>],
                        ['dark', <span key="d" className="inline-flex items-center gap-1.5"><Moon size={13} /> Dark</span>],
                      ]}
                      value={briefTheme}
                      onChange={setBriefTheme}
                    />
                  </div>
                </div>
              ) : (
                <div className="flex flex-col gap-4">
                  <div className="flex items-end gap-5">
                    <div className="flex flex-col gap-1.5">
                      <span className="text-[10px] uppercase tracking-[0.1em] text-ink-3 font-semibold">Format</span>
                      <Seg options={[['png', 'PNG'], ['pdf', 'PDF']]} value={format} onChange={setFormat} />
                    </div>
                    <div className={`flex flex-col gap-1.5 transition-opacity ${format === 'pdf' ? 'opacity-40 pointer-events-none' : ''}`}>
                      <span className="text-[10px] uppercase tracking-[0.1em] text-ink-3 font-semibold">Scale</span>
                      <Seg options={[[1, '1×'], [2, '2×']]} value={scale} onChange={setScale} />
                    </div>
                  </div>
                  {/* Board and Frames draw in the canvas's light or dark look. */}
                  <div className="flex flex-col gap-1.5">
                    <span className="text-[10px] uppercase tracking-[0.1em] text-ink-3 font-semibold">Output theme</span>
                    <Seg
                      full
                      options={[
                        ['light', <span key="l" className="inline-flex items-center gap-1.5"><Sun size={13} /> Light</span>],
                        ['dark', <span key="d" className="inline-flex items-center gap-1.5"><Moon size={13} /> Dark</span>],
                      ]}
                      value={boardTheme}
                      onChange={setBoardTheme}
                    />
                  </div>
                </div>
              )}

              {isBrief && (
                <div className="flex flex-col gap-1.5">
                  <span className="text-[10px] uppercase tracking-[0.1em] text-ink-3 font-semibold">Include in brief</span>
                  <p className="text-[11px] text-ink-3 leading-relaxed mb-1">
                    Each frame gets a page first, with its notes.
                  </p>
                  <BriefOption label={`Storyboard${panels.length ? ` · ${panels.length} shots` : ''}`} checked={includeStoryboard} disabled={!panels.length} onChange={setIncludeStoryboard} />
                  <BriefOption label="Notes" checked={includeNotes} disabled={!hasNotes} onChange={setIncludeNotes} />
                  <BriefOption label="The whole board, at the end" checked={includeBoard} disabled={!hasBoard} onChange={setIncludeBoard} />
                </div>
              )}

              {/* Frame picker — choose which frames make it into the export. */}
              {sel === 'frames' && frames.length === 0 && (
                <p className="text-[12px] text-ink-3 leading-relaxed">
                  No frames on this board yet. Select some references and press Ctrl G to frame them.
                </p>
              )}
              {sel === 'frames' && frames.length > 0 && (
                <div className="flex flex-col gap-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] uppercase tracking-[0.1em] text-ink-3 font-semibold">Frames</span>
                    <button onClick={toggleAllFrames} className="text-[11px] text-ink-3 hover:text-ink transition-colors">
                      {allFramesOn ? 'Clear all' : 'Select all'}
                    </button>
                  </div>
                  <div className="flex flex-col gap-0.5 max-h-[168px] overflow-y-auto -mx-1 px-1">
                    {frames.map((f) => {
                      const on = frameSel.has(f.id)
                      return (
                        <button
                          key={f.id}
                          onClick={() => toggleFrame(f.id)}
                          className="flex items-center gap-2.5 text-left rounded-md px-2 py-1.5 hover:bg-[var(--sand-hover)] transition-colors"
                        >
                          <span
                            className="grid place-items-center w-4 h-4 rounded-[4px] shrink-0 border-[0.5px]"
                            style={{
                              borderColor: on ? 'var(--accent)' : 'var(--border-2)',
                              background: on ? 'var(--accent)' : 'transparent',
                            }}
                          >
                            {on && <Check size={11} weight="bold" style={{ color: 'var(--accent-fg)' }} />}
                          </span>
                          <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: f.hex }} />
                          <span className="text-[13px] text-ink truncate">{f.name === 'Frame' ? 'Untitled frame' : f.name}</span>
                        </button>
                      )
                    })}
                  </div>
                </div>
              )}
            </div>

            {error && (
              <p role="alert" className="px-5 -mt-1 pb-3 text-[12px] text-warning">{error}</p>
            )}
            <div className="flex items-center justify-end gap-2 px-5 py-3.5 border-t-[0.5px]" style={{ borderColor: 'var(--border)' }}>
              <button onClick={onClose} className="h-8 px-3.5 rounded-md text-[12px] text-ink-2 hover:text-ink hover:bg-[var(--sand-hover)] transition-colors">
                Cancel
              </button>
              {isBrief && (
                <button
                  onClick={previewBrief}
                  disabled={busy}
                  className="h-8 px-3.5 rounded-md text-[12px] text-ink-2 border-[0.5px] border-[var(--border-2)] hover:bg-[var(--sand-hover)] disabled:opacity-50 transition-colors"
                >
                  Preview
                </button>
              )}
              <button
                onClick={run}
                disabled={busy || (sel === 'frames' && frameSel.size === 0)}
                className="h-8 px-4 rounded-md text-[12px] font-medium bg-accent text-accent-fg hover:opacity-90 disabled:opacity-50 transition-opacity"
              >
                {busy ? 'Exporting…' : 'Export'}
              </button>
            </div>
          </motion.div>
          {previewUrl && (
            <div className="fixed inset-0 z-[95] flex items-center justify-center p-6" style={{ background: 'rgba(10,10,10,0.6)' }}>
              <div className="w-full max-w-[1050px] h-full flex flex-col rounded-[12px] overflow-hidden border-[0.5px] border-[var(--border-2)] bg-surface">
                <div className="h-12 shrink-0 flex items-center justify-between px-4 border-b-[0.5px] border-[var(--border)]">
                  <span className="font-serif text-[17px] text-ink">Process Brief preview</span>
                  <button onClick={() => setPreviewUrl(null)} aria-label="Close preview" className="grid place-items-center w-7 h-7 rounded-md text-ink-2 hover:text-ink hover:bg-surface-3">
                    <X size={16} />
                  </button>
                </div>
                <iframe title="Process Brief preview" src={previewUrl} className="flex-1 w-full bg-white" />
              </div>
            </div>
          )}
        </motion.div>
      )}
    </AnimatePresence>
  )
}

function BriefOption({ label, checked, disabled, onChange }) {
  return (
    <label className={`flex items-center gap-2.5 rounded-md px-2 py-1.5 text-[12px] ${disabled ? 'text-ink-3 opacity-50' : 'text-ink cursor-pointer hover:bg-[var(--sand-hover)]'}`}>
      <input type="checkbox" checked={checked && !disabled} disabled={disabled} onChange={(e) => onChange(e.target.checked)} className="w-3.5 h-3.5" style={{ accentColor: 'var(--accent)' }} />
      {label}
    </label>
  )
}

// `full` stretches the control to the row width, splitting the options evenly —
// used for a control that sits alone on its own row (the output theme), so
// it fills the space instead of hugging its content with a wide empty gap beside.
function Seg({ options, value, onChange, full = false }) {
  return (
    <div
      className={`${full ? 'flex w-full' : 'inline-flex'} rounded-md border-[0.5px] overflow-hidden`}
      style={{ borderColor: 'var(--border-2)' }}
    >
      {options.map(([v, label], i) => (
        <button
          key={String(v)}
          onClick={() => onChange(v)}
          className={`h-[30px] px-3 text-[12px] transition-colors ${i > 0 ? 'border-l-[0.5px]' : ''} ${
            full ? 'flex-1 flex items-center justify-center' : ''
          } ${value === v ? 'bg-accent text-accent-fg font-medium' : 'text-ink-2 hover:bg-[var(--sand-hover)]'}`}
          style={{ borderColor: 'var(--border-2)' }}
        >
          {label}
        </button>
      ))}
    </div>
  )
}

// A filesystem-friendly stem from the project name for the Save dialog.
function fileBase(name) {
  const b = String(name || 'palma').trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
  return b || 'palma'
}
