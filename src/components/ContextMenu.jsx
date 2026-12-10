import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { motion, useReducedMotion } from 'framer-motion'

// Right-click menu at the cursor. It grows out of the click point on a spring
// (scale + a blur that sharpens as it lands) while the rows cascade in, and
// flips left / up near the window edge so it always opens toward free space —
// the transform origin follows the flip, so it still unfolds from the cursor.
// Closes on any outside click, scroll, or Escape. `items` is a list of
// { label, onClick, icon?, hint?, danger? } or { separator: true }.
//
// No layoutId here (a hover pill would be the obvious use): menus open inside
// routed views, where layoutId deadlocks the route-level AnimatePresence.
export default function ContextMenu({ x, y, items, onClose }) {
  const ref = useRef(null)
  const reduce = useReducedMotion()
  // Measured after the first layout, so the flip uses the real size.
  const [size, setSize] = useState({ w: 180, h: items.length * 30 + 12 })

  useLayoutEffect(() => {
    const el = ref.current
    if (el) setSize({ w: el.offsetWidth, h: el.offsetHeight })
  }, [items.length])

  useEffect(() => {
    const close = (e) => {
      if (ref.current && !ref.current.contains(e.target)) onClose()
    }
    const onKey = (e) => e.key === 'Escape' && onClose()
    window.addEventListener('mousedown', close)
    window.addEventListener('keydown', onKey)
    window.addEventListener('wheel', onClose, { passive: true })
    return () => {
      window.removeEventListener('mousedown', close)
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('wheel', onClose)
    }
  }, [onClose])

  const flipX = x + size.w > window.innerWidth - 8
  const flipY = y + size.h > window.innerHeight - 8
  const left = Math.max(8, flipX ? x - size.w : x)
  const top = Math.max(8, flipY ? y - size.h : y)
  const origin = `${flipY ? 'bottom' : 'top'} ${flipX ? 'right' : 'left'}`

  const panel = reduce
    ? { hidden: { opacity: 0 }, show: { opacity: 1, transition: { duration: 0.1 } } }
    : {
        hidden: { opacity: 0, scale: 0.82, filter: 'blur(8px)' },
        show: {
          opacity: 1,
          scale: 1,
          filter: 'blur(0px)',
          transition: {
            type: 'spring',
            stiffness: 520,
            damping: 30,
            mass: 0.7,
            filter: { duration: 0.18, ease: 'easeOut' },
            staggerChildren: 0.016,
            delayChildren: 0.02,
          },
        },
      }
  const row = reduce
    ? { hidden: { opacity: 1 }, show: { opacity: 1 } }
    : {
        hidden: { opacity: 0, x: flipX ? 6 : -6 },
        show: { opacity: 1, x: 0, transition: { type: 'spring', stiffness: 700, damping: 34 } },
      }

  return (
    <motion.div
      ref={ref}
      className="fixed z-[70] min-w-[176px] rounded-[10px] p-1 bg-surface-3 border-[0.5px]"
      style={{ left, top, transformOrigin: origin, borderColor: 'var(--border-2)', boxShadow: 'var(--shadow-lifted)' }}
      variants={panel}
      initial="hidden"
      animate="show"
      exit={reduce ? { opacity: 0, transition: { duration: 0.08 } } : { opacity: 0, scale: 0.94, filter: 'blur(4px)', transition: { duration: 0.11, ease: [0.4, 0, 1, 1] } }}
      onContextMenu={(e) => e.preventDefault()}
    >
      {items.map((it, i) => {
        if (it.separator) return <motion.div key={i} variants={row} className="my-1 mx-1.5 h-px bg-[var(--border)]" />
        // Icons inherit the row's text colour via currentColor — so Delete's
        // icon picks up the destructive tone for free. Regular weight, 16px.
        const Icon = it.icon
        return (
          <motion.button
            key={i}
            variants={row}
            onClick={() => {
              it.onClick()
              onClose()
            }}
            className={`group/row w-full text-left px-2.5 py-1.5 rounded-md text-[12px] flex items-center justify-between gap-4 transition-colors duration-100 hover:bg-[var(--sand-hover)] ${
              it.danger ? 'text-[var(--warning)]' : 'text-ink-2 hover:text-ink'
            }`}
          >
            <span className="flex items-center gap-2">
              {Icon && (
                <Icon size={16} weight="regular" className="transition-transform duration-150 ease-out group-hover/row:scale-110" />
              )}
              {it.label}
            </span>
            {it.hint && <span className="text-[10px] text-ink-3">{it.hint}</span>}
          </motion.button>
        )
      })}
    </motion.div>
  )
}
