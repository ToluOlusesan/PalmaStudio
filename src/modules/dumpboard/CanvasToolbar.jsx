import { useRef } from 'react'
import {
  Cursor, Hand, TextT, NotePencil, Eyedropper, UploadSimple, Broom, Export,
} from '@phosphor-icons/react'
import { useCanvasStore } from '../../store/canvasStore.js'

function Sep() {
  return <span className="w-px h-5 mx-1 bg-[var(--border)] shrink-0" />
}

// Monochrome: glyphs inherit the button ink (ink-2 at rest, ink on hover). An
// active tool becomes a solid ink chip with a light glyph.
function ToolBtn({ icon: Icon, label, active, onClick, className = '', children }) {
  return (
    <button
      onClick={onClick}
      title={label}
      aria-label={label}
      className={`inline-flex items-center gap-1.5 h-7 ${children ? 'px-2.5' : 'px-2'} rounded-lg text-[12px] transition-colors duration-[120ms] ` +
        (active
          ? 'bg-accent text-accent-fg font-medium border-[0.5px] border-transparent'
          : 'text-ink-2 hover:bg-surface-3 hover:text-ink border-[0.5px] border-transparent') +
        ` ${className}`}
    >
      {Icon && <Icon size={16} weight="regular" />}
      {children}
    </button>
  )
}

// Slim top strip — export lives here (icon + label), plus the item count. The
// drawing tools float in the dock on the board's bottom edge (ToolDock, below).
export default function CanvasToolbar({ count, onExport }) {
  return (
    <div
      data-tut="dump-export"
      className="h-11 shrink-0 flex items-center justify-end gap-2 px-3 bg-surface border-b-[0.5px]"
      style={{ borderColor: 'var(--border)' }}
    >
      <span className="text-[11px] text-ink-3 tabular-nums">
        {count} {count === 1 ? 'item' : 'items'}
      </span>
      <Sep />
      <ToolBtn icon={Export} label="Export board" onClick={onExport}>
        Export
      </ToolBtn>
    </div>
  )
}

// One dock button: a 40px square with the name (and shortcut) in a tooltip
// that rises above it — the dock sits on the board's bottom edge, so up is the
// only direction with room.
export function DockBtn({ icon: Icon, label, hint, active, onClick, tip = true }) {
  return (
    <button
      onClick={onClick}
      aria-label={label}
      aria-pressed={active ?? undefined}
      className={`group/dock relative grid place-items-center w-10 h-10 rounded-xl transition-colors duration-[120ms] ` +
        (active ? 'bg-accent text-accent-fg' : 'text-ink-2 hover:bg-[var(--sand-hover)] hover:text-ink')}
    >
      <Icon size={20} weight="regular" />
      {tip && <DockTip label={label} hint={hint} />}
    </button>
  )
}

function DockTip({ label, hint }) {
  return (
    <span
      className="dock-tip pointer-events-none absolute bottom-full left-1/2 mb-2.5 z-50 flex items-center gap-2 whitespace-nowrap rounded-md px-2 py-1 text-[11px] bg-surface-3 text-ink border-[0.5px] border-[var(--border-2)] opacity-0 group-hover/dock:opacity-100"
      style={{ boxShadow: 'var(--shadow-soft)' }}
    >
      {label}
      {hint && <span className="text-ink-3">{hint}</span>}
    </span>
  )
}

function DockSep() {
  return <span className="w-px h-6 mx-1 bg-[var(--border-2)] shrink-0" />
}

// The Board's tools as a frosted dock floating on the canvas's bottom edge
// (where a hand already rests on a canvas tool): the pointer modes (Select /
// Pan), the things you can put on the board, then Tidy — a solid, captioned
// chip so the one-click clean-up is impossible to miss. (Connecting items is
// the dot above each card, or the L key.)
export function ToolDock({ onAddLabel, onAddNote, onPickColour, onAddFiles, onTidy, extra }) {
  const tool = useCanvasStore((s) => s.tool)
  const setTool = useCanvasStore((s) => s.setTool)
  const fileRef = useRef(null)

  const onFiles = (e) => {
    if (e.target.files?.length) onAddFiles?.(e.target.files)
    e.target.value = ''
  }

  return (
    <div
      data-tut="dump-toolbar"
      className="pop-in glass-bar absolute bottom-6 left-1/2 -translate-x-1/2 z-30 flex items-center gap-0.5 rounded-[18px] p-1.5"
      onMouseDown={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
    >
      <DockBtn icon={Cursor} label="Select" hint="V" active={tool === 'select'} onClick={() => setTool('select')} />
      <DockBtn icon={Hand} label="Pan" hint="H · Space" active={tool === 'pan'} onClick={() => setTool('pan')} />
      <DockSep />
      <DockBtn icon={TextT} label="Label" hint="Double-click" onClick={onAddLabel} />
      <DockBtn icon={NotePencil} label="Note" onClick={onAddNote} />
      <DockBtn icon={Eyedropper} label="Eyedropper — pick any colour on screen" hint="I" onClick={onPickColour} />
      <DockBtn icon={UploadSimple} label="Import photo or video" onClick={() => fileRef.current?.click()} />
      <DockSep />
      <button
        onClick={onTidy}
        aria-label="Tidy the board"
        className="group/dock relative flex items-center gap-1.5 h-10 px-3.5 rounded-xl bg-accent text-accent-fg text-[12px] font-medium transition-[opacity,transform] duration-[120ms] hover:opacity-90 active:scale-95"
      >
        <Broom size={18} weight="regular" />
        Tidy
        <DockTip label="Pack the board into tidy rows" />
      </button>
      {extra && (
        <>
          <DockSep />
          {extra}
        </>
      )}
      <input ref={fileRef} type="file" accept="image/*,video/*" multiple className="hidden" onChange={onFiles} />
    </div>
  )
}

