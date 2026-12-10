import { hasCrop, scaleCrop } from './cropGeometry.js'

// Minimum card size on the board.
export const MIN_W = 60
export const MIN_H = 48
// Labels resize by their type size (the box follows the text), within these.
export const LABEL_FS = 18
export const LABEL_FS_MIN = 10
export const LABEL_FS_MAX = 240
// Notes carry a type size too, scaled when the note is scaled from a corner.
export const NOTE_FS = 13
export const NOTE_FS_MIN = 9
export const NOTE_FS_MAX = 160
// A colour swatch's smallest diameter, and its box's height-to-width ratio
// (the circle plus room for its hex underneath).
export const SWATCH_MIN = 24
export const SWATCH_RATIO = 1.36

// Smallest uniform scale a batch can take before any member hits its minimum
// size (a label's floor is its minimum type size).
export function batchMinScale(batch) {
  return Math.max(
    ...batch.map((it) =>
      it.type === 'label'
        ? LABEL_FS_MIN / (it.fontSize || LABEL_FS)
        : it.type === 'swatch'
          ? SWATCH_MIN / it.width
          : Math.max(MIN_W / it.width, MIN_H / it.height)
    )
  )
}

// Scale a set of items by k about an anchor point (canvas coords) — positions,
// sizes, crops, and a label's type size so its re-measured box agrees.
export function scaleBatch(batch, k, anchorX, anchorY) {
  return batch.map((it) => {
    const label = it.type === 'label'
    const free = label || it.type === 'swatch' // no card minimum
    return {
      id: it.id,
      x: Math.round(anchorX + (it.x - anchorX) * k),
      y: Math.round(anchorY + (it.y - anchorY) * k),
      width: free ? Math.round(it.width * k) : Math.max(MIN_W, Math.round(it.width * k)),
      height: free ? Math.round(it.height * k) : Math.max(MIN_H, Math.round(it.height * k)),
      ...(label ? { fontSize: Math.round(Math.max(LABEL_FS_MIN, Math.min(LABEL_FS_MAX, (it.fontSize || LABEL_FS) * k))) } : {}),
      ...(it.type === 'note' ? { fontSize: Math.round(Math.max(NOTE_FS_MIN, Math.min(NOTE_FS_MAX, (it.fontSize || NOTE_FS) * k))) } : {}),
      ...(hasCrop(it) ? { crop: scaleCrop(it.crop, k) } : {}),
    }
  })
}
