// Board item migrations applied on load (and defensively before export, since
// exports read the session slice, which only catches up on the next autosave).
// Idempotent: running it twice changes nothing.
//
// 1.5.0 — comments are gone; notes do the same job. Every comment becomes a
// note at its expanded size (a collapsed pin had no readable size of its own),
// keeping its text and a matching colour. The old pastel note tints map onto
// the saturated set that replaced them.

// The saturated note set (CanvasItem's NOTE_COLORS): paper, ink, then six
// marker colours.
export const NOTE_COLORS = ['#ffffff', '#141414', '#FFD43B', '#FF922B', '#FF6B9A', '#51CF66', '#4DABF7', '#9775FA']

const OLD_NOTE = {
  '#fef3c7': '#FFD43B',
  '#fde2e4': '#FF6B9A',
  '#dcf3e4': '#51CF66',
  '#dbeafe': '#4DABF7',
  '#ede4fb': '#9775FA',
}
const OLD_COMMENT = {
  '#8a8f98': '#ffffff',
  '#d85c53': '#FF6B9A',
  '#d89a4e': '#FF922B',
  '#5fa968': '#51CF66',
  '#5b8bc4': '#4DABF7',
  '#9b7bc4': '#9775FA',
}

export function migrateItem(it) {
  if (!it) return it
  if (it.type === 'comment') {
    // eslint-disable-next-line no-unused-vars
    const { collapsed, anchorId, ...rest } = it
    return {
      ...rest,
      type: 'note',
      color: OLD_COMMENT[(it.color || '').toLowerCase()] || '#ffffff',
      width: Math.max(150, it.width || 200),
      height: Math.max(96, it.height || 96),
    }
  }
  if (it.type === 'note' && it.color && OLD_NOTE[it.color.toLowerCase()]) {
    return { ...it, color: OLD_NOTE[it.color.toLowerCase()] }
  }
  return it
}

// Returns the same array when nothing needed migrating, so callers can skip
// work (and React can skip renders) on already-current boards.
export function migrateItems(items = []) {
  let changed = false
  const out = items.map((it) => {
    const m = migrateItem(it)
    if (m !== it) changed = true
    return m
  })
  return changed ? out : items
}

// Dark or light ink for text on a note tint, by perceived luminance.
export function inkOn(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || '')
  if (!m) return '#0a0a0a'
  const n = parseInt(m[1], 16)
  const r = (n >> 16) & 255
  const g = (n >> 8) & 255
  const b = n & 255
  return 0.299 * r + 0.587 * g + 0.114 * b > 150 ? '#0a0a0a' : '#f5f5f5'
}
