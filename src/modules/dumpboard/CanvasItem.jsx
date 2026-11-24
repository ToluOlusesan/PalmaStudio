import { memo, useState, useEffect, useLayoutEffect, useRef } from 'react'
import { ImageBroken, ChatCircle, Minus, Lock, LinkSimple } from '@phosphor-icons/react'
import { useCanvasStore } from '../../store/canvasStore.js'
import { snapToGrid, loadImageSize } from '../../utils/canvasUtils.js'
import { isGifItem } from '../../utils/pathUtils.js'
import { hasCrop, resolveCrop, clampCrop, scaleCrop, cropStyle } from '../../utils/cropGeometry.js'
import { MIN_W, MIN_H, LABEL_FS, LABEL_FS_MIN, LABEL_FS_MAX, batchMinScale, scaleBatch } from '../../utils/scaleItems.js'
import { openExternalUrl, toAssetUrl } from '../../utils/platform.js'
import Badge from '../../components/Badge.jsx'
import CanvasVideo from './CanvasVideo.jsx'
import CanvasGif from './CanvasGif.jsx'

const TIDY_EASE = 'cubic-bezier(0.25, 0.46, 0.45, 0.94)'
const PIN = 30 // collapsed-comment pin size

// Handle placement. Each sits half in / half out of the card edge so it can be
// grabbed from either side of the boundary.
const CORNERS = [
  { dir: 'nw', left: '0%', top: '0%', cursor: 'nwse-resize' },
  { dir: 'ne', left: '100%', top: '0%', cursor: 'nesw-resize' },
  { dir: 'sw', left: '0%', top: '100%', cursor: 'nesw-resize' },
  { dir: 'se', left: '100%', top: '100%', cursor: 'nwse-resize' },
]
const SIDES = [
  { dir: 'w', left: '0%', top: '50%' },
  { dir: 'e', left: '100%', top: '50%' },
]

// A single absolutely-positioned canvas item (image / video / note / comment /
// label).
// Drag moves it (screen delta ÷ zoom); the corner and side handles resize it,
// each pinning the side opposite itself. While the
// canvas is in pan mode the item yields so the canvas can pan. `animating`
// turns on the 300ms positional transition used by Tidy / Breathe. A collapsed
// comment renders as a small pin and expands on click.
//
// Resizing media follows Figma's split: a plain corner drag SCALES (aspect
// locked — the picture never distorts), Ctrl/⌘-drag CROPS (the frame changes
// around a picture that stays put), and Shift-drag is the old free resize for
// when you really do want to squash something. Ctrl-dragging the picture itself
// slides it inside its crop. See utils/cropGeometry.js for the model.
function CanvasItem({ item, zoom = 1, selected, panMode, animating, onContextMenu, onOpenMedia }) {
  const updateItem = useCanvasStore((s) => s.updateItem)
  const bringToFront = useCanvasStore((s) => s.bringToFront)
  const select = useCanvasStore((s) => s.select)


  const [dragging, setDragging] = useState(false)
  // A note grown from a connector drop opens ready to type (one-shot flag).
  const [editing, setEditing] = useState(() => !!item.autoEdit)
  useEffect(() => {
    if (item.autoEdit) updateItem(item.id, { autoEdit: undefined })
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const [sizing, setSizing] = useState(null) // 'scale' | 'crop' | 'free' | 'type' — live badge
  // Part of a multi-selection: the selection box owns the handles then (drawn
  // by the board around the whole set / frame), so the cards don't each grow
  // their own. A boolean selector, so only a change in that state re-renders.
  const inMulti = useCanvasStore((s) => selected && s.selectedIds.length > 1)
  const rootRef = useRef(null)

  const isMedia = item.type === 'image' || item.type === 'video'
  const isGif = isGifItem(item)

  // Earlier video captures stored a full PNG on disk but pointed their cards
  // at a 640px JPEG preview. Upgrade those existing cards to their saved PNG
  // after confirming it still loads; the item then persists the sharper src.
  useEffect(() => {
    if (item.type !== 'image' || !item.src?.startsWith('data:image/jpeg;') ||
        !/[\\/]assets[\\/]frames[\\/].+\.png$/i.test(item.path || '')) return
    let cancelled = false
    toAssetUrl(item.path).then(async (src) => {
      if (!src || !(await loadImageSize(src)) || cancelled) return
      updateItem(item.id, { src })
    }).catch(() => {})
    return () => { cancelled = true }
  }, [item.id, item.path, item.src, item.type, updateItem])

  // Intrinsic pixel size of whatever is painted in this card — read straight off
  // the live element, so nothing extra has to be stored on the item. Returns
  // null until the media has actually decoded: a crop derived from a guessed
  // aspect ratio would lock the picture into that wrong shape permanently (the
  // drawn size is what gets persisted), so the crop gestures sit out until the
  // real dimensions are known rather than working from a placeholder.
  const naturalSize = () => {
    const el = rootRef.current?.querySelector('img, canvas, video')
    const w = el?.naturalWidth || el?.videoWidth || el?.width || 0
    const h = el?.naturalHeight || el?.videoHeight || el?.height || 0
    return w > 0 && h > 0 ? { w, h } : null
  }

  const isComment = item.type === 'comment'
  const isLabel = item.type === 'label'
  const collapsed = isComment && item.collapsed
  const boxW = collapsed ? PIN : item.width
  const boxH = collapsed ? PIN : item.height

  // Smoothly grow/shrink the box when a comment toggles between its pin and its
  // card. Enabled only briefly around the toggle so a live resize-drag never
  // gets the lagging transition.
  const [sizeAnim, setSizeAnim] = useState(false)
  const prevCollapsed = useRef(collapsed)
  useEffect(() => {
    if (prevCollapsed.current === collapsed) return
    prevCollapsed.current = collapsed
    setSizeAnim(true)
    const t = setTimeout(() => setSizeAnim(false), 220)
    return () => clearTimeout(t)
  }, [collapsed])

  const startDrag = (e) => {
    if (panMode || e.button !== 0 || editing) return
    e.stopPropagation()
    // A stray document selection that spans cards (left by a double-click or a
    // triple-click somewhere) turns this press into a native HTML drag of the
    // selection, which then swallows the mouseup and leaves the card stuck to
    // the pointer. Clear it before the drag starts.
    if (!e.target.closest?.('textarea, input, [contenteditable="true"]')) window.getSelection()?.removeAllRanges()
    const store = useCanvasStore.getState()

    // Selection: shift toggles; clicking an unselected item selects just it.
    // Clicking an item that's already part of a multi-selection keeps the whole
    // group so the drag moves them together.
    // Exception: pressing a member while its whole frame is selected (from the
    // title chip) narrows to that member — content drags move content, the
    // title moves the frame.
    const wholeFrame = item.groupId &&
      store.items.filter((it) => it.groupId === item.groupId).every((it) => store.selectedIds.includes(it.id)) &&
      store.selectedIds.every((sid) => store.items.find((it) => it.id === sid)?.groupId === item.groupId)
    if (e.shiftKey) select(item.id, true)
    else if (!store.selectedIds.includes(item.id) || (wholeFrame && store.selectedIds.length > 1)) select(item.id, false)

    // Locked items can be selected (to unlock) but never dragged.
    if (item.locked) return

    // Ctrl/⌘-drag on media slides the picture inside its frame instead of
    // moving the card — the other half of Figma's crop gesture, and the only
    // way to choose WHICH part of a cropped image you keep. Falls through to a
    // normal move while the picture is still loading (see naturalSize).
    const natForPan = isMedia && (e.ctrlKey || e.metaKey) ? naturalSize() : null
    if (natForPan) return startCropPan(e, natForPan)

    const sel = useCanvasStore.getState().selectedIds
    const baseIds = sel.includes(item.id) && sel.length ? sel : [item.id]
    // Comments pinned to a dragged image follow it (move together).
    const allItems = useCanvasStore.getState().items
    const followers = allItems
      .filter(
        (it) =>
          it.type === 'comment' && it.anchorId && baseIds.includes(it.anchorId) && !baseIds.includes(it.id)
      )
      .map((it) => it.id)
    // Locked members of the selection stay put even while the rest drags.
    const ids = [...baseIds, ...followers].filter((id) => {
      const it = allItems.find((i) => i.id === id)
      return it && !it.locked
    })
    if (!ids.length) return
    bringToFront(item.id)

    const { zoom, items } = useCanvasStore.getState()
    const starts = new Map(
      ids.map((id) => {
        const it = items.find((i) => i.id === id)
        return [id, { x: it.x, y: it.y }]
      })
    )
    setDragging(true)

    // Pre-drag positions: frames are judged by the shape they had before the
    // drag (see groupBoxes in canvasStore).
    const from = Object.fromEntries([...starts].map(([id, p]) => [id, p]))
    let moved = false
    let raf = 0
    let lastEv = null
    // Coalesce pointer moves to one store update per frame — mouse events can
    // arrive several times per frame and each update re-renders the board.
    const frame = () => {
      raf = 0
      const ev = lastEv
      const dx = (ev.clientX - e.clientX) / zoom
      const dy = (ev.clientY - e.clientY) / zoom
      useCanvasStore.getState().applyPositions(
        ids.map((id) => {
          const st = starts.get(id)
          return { id, x: Math.round(st.x + dx), y: Math.round(st.y + dy) }
        })
      )
      // Live drop-target highlight: the frame the grabbed item is over —
      // including its own, measured without the dragged items, so you can see
      // whether a drop keeps it in (and reorders) or takes it out.
      if (item.type !== 'comment') {
        const st = starts.get(item.id)
        const cx = Math.round(st.x + dx) + item.width / 2
        const cy = Math.round(st.y + dy) + item.height / 2
        const store = useCanvasStore.getState()
        store.setDropTarget(store.groupAt(cx, cy, null, from))
      }
    }
    const move = (ev) => {
      if (!moved && (Math.abs(ev.clientX - e.clientX) > 2 || Math.abs(ev.clientY - e.clientY) > 2)) {
        moved = true
        useCanvasStore.getState().pushHistory() // one undo entry for the whole drag
        useCanvasStore.getState().setDraggingItems(true, from) // hide overlays during drag
      }
      if (!moved) return
      lastEv = ev
      if (!raf) raf = requestAnimationFrame(frame)
    }
    const up = () => {
      if (raf) {
        cancelAnimationFrame(raf)
        frame()
      }
      setDragging(false)
      useCanvasStore.getState().setDropTarget(null)
      useCanvasStore.getState().setDraggingItems(false)
      if (moved) {
        // Grid Snap: settle every dragged item's origin onto the 24px grid.
        const cur = useCanvasStore.getState().items
        useCanvasStore.getState().applyPositions(
          ids.map((id) => {
            const it = cur.find((i) => i.id === id)
            return { id, x: snapToGrid(it.x), y: snapToGrid(it.y) }
          })
        )
        // If the grabbed item is a comment, (re)anchor it to whatever image its
        // centre now sits over — or detach it if it's over empty canvas.
        if (isComment) {
          const after = useCanvasStore.getState().items
          const c = after.find((i) => i.id === item.id)
          if (c) {
            const cw = c.collapsed ? PIN : c.width
            const ch = c.collapsed ? PIN : c.height
            const cx = c.x + cw / 2
            const cy = c.y + ch / 2
            const over = after
              .filter((i) => i.type === 'image' && !i.missing)
              .sort((a, b) => (b.zIndex || 0) - (a.zIndex || 0))
              .find((i) => cx >= i.x && cx <= i.x + i.width && cy >= i.y && cy <= i.y + i.height)
            updateItem(item.id, { anchorId: over ? over.id : null })
          }
        } else {
          // Where the grabbed item landed, judged against each frame's shape
          // before the drag (all of this rides on the drag's single undo entry):
          //  · over another frame → the dragged set joins it (one frame dropped
          //    on another merges them);
          //  · back inside its own frame → it stays; a laid-out frame (grid /
          //    masonry / row) re-flows with it in its new place, so dragging a
          //    member is how you reorder;
          //  · outside its own frame → the dragged members leave it, and a
          //    laid-out frame closes the gap.
          // Re-flows are applied right here, not a frame later, so an immediate
          // Ctrl Z can't race them; `gliding` arms the board's transition in
          // the same render so they still animate.
          const store = useCanvasStore.getState()
          const after = store.items
          const me = after.find((i) => i.id === item.id)
          if (me) {
            const cx = me.x + me.width / 2
            const cy = me.y + me.height / 2
            const target = store.groupAt(cx, cy, null, from)
            const movable = ids.filter((id) => after.find((i) => i.id === id)?.type !== 'comment')
            const gid = me.groupId
            const layout = me.groupLayout && me.groupLayout !== 'free'
            const othersStay = gid && after.some((i) => i.groupId === gid && !from[i.id])
            // The frame's pre-drag top-left, so a re-flow never slides it.
            const pre = gid ? after.filter((i) => i.groupId === gid).map((i) => from[i.id] || i) : []
            const origin = pre.length ? { x: Math.min(...pre.map((p) => p.x)), y: Math.min(...pre.map((p) => p.y)) } : null
            const reflow = (fn) => {
              store.setGliding(true)
              fn()
              setTimeout(() => useCanvasStore.getState().setGliding(false), 380)
            }
            if (target && target !== gid) {
              store.addToGroup(movable, target)
            } else if (gid && othersStay && target !== gid) {
              const leaving = movable.filter((id) => after.find((i) => i.id === id)?.groupId === gid)
              if (layout) reflow(() => {
                store.releaseFromGroup(leaving)
                store.arrangeGroup(gid, origin)
              })
              else store.releaseFromGroup(leaving)
            } else if (gid && target === gid && layout) {
              reflow(() => store.arrangeGroup(gid, origin))
            }
          }
        }
      } else if (isComment && item.collapsed) {
        // A click (no drag) on a collapsed comment expands it.
        updateItem(item.id, { collapsed: false })
      }
      window.removeEventListener('mousemove', move)
      window.removeEventListener('mouseup', up)
    }
    window.addEventListener('mousemove', move)
    window.addEventListener('mouseup', up)
  }

  // Ctrl/⌘-drag on the picture: slide it inside its frame. Materialises a crop
  // from the current cover fit on first use, so an image that has never been
  // cropped starts exactly where it looks like it is.
  const startCropPan = (e, nat) => {
    e.stopPropagation()
    e.preventDefault()
    const { zoom } = useCanvasStore.getState()
    const startCrop = resolveCrop(item, nat.w, nat.h)
    setSizing('crop')
    let pushed = false
    const move = (ev) => {
      if (!pushed) {
        pushed = true
        useCanvasStore.getState().pushHistory()
      }
      const dx = (ev.clientX - e.clientX) / zoom
      const dy = (ev.clientY - e.clientY) / zoom
      updateItem(item.id, {
        crop: clampCrop({ ...startCrop, x: startCrop.x + dx, y: startCrop.y + dy }, item.width, item.height),
      })
    }
    const up = () => {
      setSizing(null)
      window.removeEventListener('mousemove', move)
      window.removeEventListener('mouseup', up)
    }
    window.addEventListener('mousemove', move)
    window.addEventListener('mouseup', up)
  }

  // Resize from any handle. `dir` names the edges the handle owns — 'se', 'w',
  // 'ne' and so on — and the side OPPOSITE it stays pinned, so dragging the left
  // handle grows the card leftwards instead of shuffling the whole thing right.
  // (A lone bottom-right handle could only ever anchor the top-left corner,
  // which is why sizing something against a neighbour used to take two moves:
  // resize, then drag back.)
  //
  // Which of the three resizes you get is decided at mousedown and held for the
  // whole drag, so the card can't change behaviour under your hand halfway:
  //   plain  → scale, aspect locked (media) / free (notes, comments)
  //   Ctrl/⌘ → crop: the frame moves, the picture doesn't
  //   Shift  → free resize, for deliberate squashing
  const startResize = (e, dir) => {
    e.stopPropagation()
    e.preventDefault()
    const store = useCanvasStore.getState()
    const batch = store.selectedIds.length > 1 && store.selectedIds.includes(item.id)
      ? store.items.filter((it) => store.selectedIds.includes(it.id) && !it.locked)
      : []
    if (batch.length > 1) {
      const left = Math.min(...batch.map((it) => it.x))
      const top = Math.min(...batch.map((it) => it.y))
      const right = Math.max(...batch.map((it) => it.x + it.width))
      const bottom = Math.max(...batch.map((it) => it.y + it.height))
      const centerX = (left + right) / 2
      const centerY = (top + bottom) / 2
      const groupWidth = right - left
      const groupHeight = bottom - top
      const minScale = batchMinScale(batch)
      const { zoom } = store
      const startX = e.clientX
      const startY = e.clientY
      const west = dir.includes('w')
      const east = dir.includes('e')
      const north = dir.includes('n')
      const south = dir.includes('s')
      const anchorX = west ? right : east ? left : centerX
      const anchorY = north ? bottom : south ? top : centerY
      setSizing('scale')
      let pushed = false
      const move = (ev) => {
        if (!pushed) {
          pushed = true
          useCanvasStore.getState().pushHistory()
        }
        const rawX = (ev.clientX - startX) / zoom
        const rawY = (ev.clientY - startY) / zoom
        const dx = east ? rawX : west ? -rawX : 0
        const dy = south ? rawY : north ? -rawY : 0
        const scaleDelta = west || east
          ? north || south
            ? (dx * groupWidth + dy * groupHeight) / (groupWidth ** 2 + groupHeight ** 2)
            : dx / groupWidth
          : dy / groupHeight
        const k = Math.max(minScale, 1 + scaleDelta)
        useCanvasStore.getState().updateItems(scaleBatch(batch, k, anchorX, anchorY))
      }
      const up = () => {
        setSizing(null)
        window.removeEventListener('mousemove', move)
        window.removeEventListener('mouseup', up)
      }
      window.addEventListener('mousemove', move)
      window.addEventListener('mouseup', up)
      return
    }
    bringToFront(item.id)
    const { zoom } = useCanvasStore.getState()
    // A label resizes by its type size: any handle scales the text (the box is
    // re-measured from it), pinned at the side opposite the handle.
    if (isLabel) {
      const fs0 = item.fontSize || LABEL_FS
      const sx = e.clientX
      const sy = e.clientY
      const w0 = item.width
      const h0 = item.height
      const x0 = item.x
      const y0 = item.y
      const N = dir.includes('n')
      const S = dir.includes('s')
      const W = dir.includes('w')
      const E = dir.includes('e')
      setSizing('type')
      let pushed = false
      const move = (ev) => {
        if (!pushed) {
          pushed = true
          useCanvasStore.getState().pushHistory()
        }
        const rawX = (ev.clientX - sx) / zoom
        const rawY = (ev.clientY - sy) / zoom
        const dx = E ? rawX : W ? -rawX : 0
        const dy = S ? rawY : N ? -rawY : 0
        const k = E || W
          ? N || S
            ? 1 + (dx * w0 + dy * h0) / (w0 * w0 + h0 * h0)
            : 1 + dx / w0
          : 1 + dy / h0
        const fontSize = Math.round(Math.max(LABEL_FS_MIN, Math.min(LABEL_FS_MAX, fs0 * k)))
        const kk = fontSize / fs0
        const width = Math.round(w0 * kk)
        const height = Math.round(h0 * kk)
        updateItem(item.id, {
          fontSize,
          width,
          height,
          x: Math.round(W ? x0 + (w0 - width) : E ? x0 : x0 + (w0 - width) / 2),
          y: Math.round(N ? y0 + (h0 - height) : S ? y0 : y0 + (h0 - height) / 2),
        })
      }
      const up = () => {
        setSizing(null)
        window.removeEventListener('mousemove', move)
        window.removeEventListener('mouseup', up)
      }
      window.addEventListener('mousemove', move)
      window.addEventListener('mouseup', up)
      return
    }
    const nat = isMedia ? naturalSize() : null
    const crop = nat ? resolveCrop(item, nat.w, nat.h) : null
    // Crop needs the picture's real dimensions; without them (still decoding)
    // it degrades to a scale, which needs nothing but the frame.
    const mode = crop && (e.ctrlKey || e.metaKey) ? 'crop' : !isMedia || e.shiftKey ? 'free' : 'scale'
    const N = dir.includes('n')
    const S = dir.includes('s')
    const W = dir.includes('w')
    const E = dir.includes('e')
    const start = {
      x: e.clientX,
      y: e.clientY,
      w: item.width,
      h: item.height,
      itemX: item.x,
      itemY: item.y,
      zoom,
      crop,
    }
    setSizing(mode)
    let pushed = false

    // Place a freshly-sized frame so the handle's opposite side doesn't move.
    // On the axis a side handle doesn't drive, the frame grows about its centre
    // — the only choice that doesn't make an edge drag creep the card sideways.
    const anchored = (w, h) => ({
      x: Math.round(W ? start.itemX + (start.w - w) : E ? start.itemX : start.itemX + (start.w - w) / 2),
      y: Math.round(N ? start.itemY + (start.h - h) : S ? start.itemY : start.itemY + (start.h - h) / 2),
    })

    const move = (ev) => {
      if (!pushed) {
        pushed = true
        useCanvasStore.getState().pushHistory() // one undo entry for the resize
      }
      // Outward-positive deltas: dragging the west handle left grows the card,
      // which is a NEGATIVE clientX delta — so each side flips its own sign and
      // the rest of the maths stays direction-agnostic.
      const rawX = (ev.clientX - start.x) / start.zoom
      const rawY = (ev.clientY - start.y) / start.zoom
      const dx = E ? rawX : W ? -rawX : 0
      const dy = S ? rawY : N ? -rawY : 0

      if (mode === 'scale') {
        // Project the drag onto whatever the handle drives — the frame diagonal
        // for a corner, the single axis for a side — so the handle tracks the
        // cursor while width and height stay locked to each other.
        const k = Math.max(
          MIN_W / start.w,
          MIN_H / start.h,
          E || W
            ? N || S
              ? 1 + (dx * start.w + dy * start.h) / (start.w * start.w + start.h * start.h)
              : 1 + dx / start.w
            : 1 + dy / start.h
        )
        const width = Math.round(start.w * k)
        const height = Math.round(start.h * k)
        updateItem(item.id, {
          width,
          height,
          ...anchored(width, height),
          ...(hasCrop(item) ? { crop: scaleCrop(start.crop, k) } : {}),
        })
        return
      }

      // Crop: the frame closes into the picture (never past it — there'd be
      // nothing to show), and the picture itself is left at exactly its size.
      // Because the frame's origin can move, the crop offset has to move by the
      // same amount in reverse, or the picture would slide along with the frame
      // instead of staying put on the board.
      if (mode === 'crop') {
        const width = Math.round(Math.max(MIN_W, Math.min(start.crop.w, start.w + dx)))
        const height = Math.round(Math.max(MIN_H, Math.min(start.crop.h, start.h + dy)))
        const at = anchored(width, height)
        updateItem(item.id, {
          width,
          height,
          ...at,
          crop: clampCrop(
            {
              ...start.crop,
              x: start.crop.x - (at.x - start.itemX),
              y: start.crop.y - (at.y - start.itemY),
            },
            width,
            height
          ),
        })
        return
      }

      const width = Math.max(MIN_W, Math.round(start.w + dx))
      const height = Math.max(MIN_H, Math.round(start.h + dy))
      updateItem(item.id, {
        width,
        height,
        ...anchored(width, height),
        ...(hasCrop(item) ? { crop: clampCrop(start.crop, width, height) } : {}),
      })
    }
    const up = () => {
      setSizing(null)
      window.removeEventListener('mousemove', move)
      window.removeEventListener('mouseup', up)
    }
    window.addEventListener('mousemove', move)
    window.addEventListener('mouseup', up)
  }

  // Drag from the link handle to another item to connect them. The moving end
  // follows the cursor (in canvas coords); on release over an item we add an edge.
  const startLink = (e) => {
    if (panMode) return
    e.stopPropagation()
    e.preventDefault()
    const root = document.querySelector('[data-canvas-root]')
    if (!root) return
    const rect = root.getBoundingClientRect()
    const toCanvas = (cx, cy) => {
      const { panX, panY, zoom } = useCanvasStore.getState()
      return { x: (cx - rect.left - panX) / zoom, y: (cy - rect.top - panY) / zoom }
    }
    const fromId = item.id
    const setLinking = useCanvasStore.getState().setLinking
    const p0 = toCanvas(e.clientX, e.clientY)
    setLinking({ fromId, x: p0.x, y: p0.y })
    const move = (ev) => {
      const p = toCanvas(ev.clientX, ev.clientY)
      setLinking({ fromId, x: p.x, y: p.y })
    }
    const up = (ev) => {
      window.removeEventListener('mousemove', move)
      window.removeEventListener('mouseup', up)
      const p = toCanvas(ev.clientX, ev.clientY)
      const hit = useCanvasStore
        .getState()
        .items.filter(
          (it) =>
            it.id !== fromId &&
            it.type !== 'comment' &&
            p.x >= it.x &&
            p.x <= it.x + it.width &&
            p.y >= it.y &&
            p.y <= it.y + it.height
        )
        .sort((a, b) => (b.zIndex || 0) - (a.zIndex || 0))[0]
      if (hit) useCanvasStore.getState().addEdge(fromId, hit.id)
      else if (Math.hypot(p.x - p0.x, p.y - p0.y) * useCanvasStore.getState().zoom > 40) {
        // Dropped on empty board: grow a connected label there (Xmind-style),
        // already in edit mode. One undo step for label + link.
        const st = useCanvasStore.getState()
        const labelId = st.addItem({ type: 'label', content: '', x: Math.round(p.x - 40), y: Math.round(p.y - 17), width: 80, height: 34, autoEdit: true })
        st.addEdge(fromId, labelId, { history: false })
      }
      setLinking(null)
    }
    window.addEventListener('mousemove', move)
    window.addEventListener('mouseup', up)
  }

  // How the picture is painted: cover-fit until the card has been cropped, then
  // absolutely placed at exactly the drawn size the crop records.
  const mediaClassName = hasCrop(item)
    ? 'pointer-events-none select-none'
    : 'w-full h-full object-cover pointer-events-none select-none'
  const mediaStyle = hasCrop(item) ? cropStyle(item.crop) : undefined

  const batchSelected = selected && useCanvasStore.getState().selectedIds.length > 1
  const resizeHint = batchSelected
    ? 'Drag to scale selected items together'
    : isLabel
    ? 'Drag to resize the text'
    : isMedia
    ? 'Drag to scale · Ctrl-drag to crop · Shift-drag to stretch'
    : 'Drag to resize'

  return (
    <div
      ref={rootRef}
      role="group"
      tabIndex={0}
      onMouseDown={startDrag}
      // Cards move with the board's own drag; a native HTML drag of a card is
      // never wanted (it would swallow the mouseup mid-move).
      onDragStart={(e) => e.preventDefault()}
      onMouseEnter={() => useCanvasStore.getState().setHoverItem(item.id)}
      onMouseLeave={() => useCanvasStore.getState().setHoverItem(null)}
      onContextMenu={(e) => {
        e.preventDefault()
        e.stopPropagation()
        onContextMenu?.(e, item)
      }}
      className={`absolute group outline-none`}
      style={{
        left: item.x,
        top: item.y,
        width: boxW,
        height: boxH,
        // Comments (annotations) always sit above content — otherwise bringing an
        // image to front when you click/drag it would hide a pinned comment.
        zIndex: isComment ? 100000 + (item.zIndex || 0) : item.zIndex,
        cursor: panMode ? 'inherit' : dragging ? 'grabbing' : 'grab',
        transform: dragging ? 'scale(1.02)' : 'none',
        transition: dragging
          ? 'none'
          : animating
            ? `left 300ms ${TIDY_EASE}, top 300ms ${TIDY_EASE}, width 300ms ${TIDY_EASE}, height 300ms ${TIDY_EASE}`
            : sizeAnim
              ? `width 200ms ${TIDY_EASE}, height 200ms ${TIDY_EASE}, transform 80ms ease`
              : 'transform 80ms ease',
      }}
    >
      <div
        onDoubleClick={(e) => {
          if (item.type !== 'image' || item.missing) return
          e.preventDefault()
          e.stopPropagation()
          onOpenMedia?.(item)
        }}
        className={`card-in w-full h-full relative ${isLabel ? 'overflow-visible' : 'overflow-hidden'} ${item.placeholder || isLabel ? '' : 'bg-surface-2'} ${
          selected || dragging || item.placeholder ? '' : isLabel ? 'label-rest' : 'card-rest'
        } ${collapsed ? 'rounded-full' : 'rounded-[6px]'}`}
        style={{
          border: item.placeholder || isLabel ? 'none' : '0.5px solid var(--border-2)',
          // Selected/dragging take an explicit shadow (ring + lift). At rest the
          // `card-rest` class owns the shadow so it can lift smoothly on hover.
          ...(selected || dragging
            ? {
                boxShadow:
                  (selected ? '0 0 0 1.5px var(--accent), ' : '') +
                  (isLabel ? '0 0 0 0 transparent' : dragging ? 'var(--shadow-lifted)' : 'var(--shadow-soft)'),
              }
            : {}),
        }}
      >
        {item.missing ? (
          <MissingItem item={item} />
        ) : isGif ? (
          <CanvasGif item={item} mediaClassName={mediaClassName} mediaStyle={mediaStyle} />
        ) : item.type === 'image' ? (
          <img
            src={item.src}
            alt={item.label}
            draggable={false}
            decoding="async"
            className={mediaClassName}
            style={mediaStyle}
          />
        ) : item.type === 'video' ? (
          <CanvasVideo item={item} mediaClassName={mediaClassName} mediaStyle={mediaStyle} />
        ) : isLabel ? (
          <LabelItem item={item} editing={editing} setEditing={setEditing} updateItem={updateItem} />
        ) : item.type === 'comment' ? (
          <CommentItem
            item={item}
            collapsed={collapsed}
            editing={editing}
            setEditing={setEditing}
            updateItem={updateItem}
          />
        ) : (
          <NoteItem
            item={item}
            zoom={zoom}
            editing={editing}
            setEditing={setEditing}
            updateItem={updateItem}
          />
        )}

        {/* Lock badge — small, persistent so a locked item reads as locked. */}
        {item.locked && (
          <div className="absolute top-1.5 left-1.5 grid place-items-center w-5 h-5 rounded-full bg-[rgba(10,10,10,0.7)] text-[#f5f5f5] pointer-events-none">
            <Lock size={11} weight="fill" />
          </div>
        )}

        {item.missing && (
          <div className="absolute top-1.5 right-1.5">
            <Badge variant="warning">missing</Badge>
          </div>
        )}
      </div>

      {/* Link previews retain a quiet way back to the original post without
          turning the board into a feed. It is visible on hover/selection only. */}
      {item.sourceUrl && !item.missing && !collapsed && (
        <button
          onMouseDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation()
            openExternalUrl(item.sourceUrl)
          }}
          title="Open original link"
          aria-label="Open original link"
          className="absolute top-1.5 left-1.5 z-10 grid place-items-center w-6 h-6 rounded-full text-[#0a0a0a] opacity-0 pointer-events-none group-hover:opacity-100 group-hover:pointer-events-auto transition-opacity duration-150"
          style={{ background: 'rgba(255,255,255,0.82)', backdropFilter: 'blur(6px)', WebkitBackdropFilter: 'blur(6px)', border: '0.5px solid var(--border)', boxShadow: 'var(--shadow-soft)', transform: 'scale(var(--control-inv-zoom, 1))', transformOrigin: 'top left' }}
        >
          <LinkSimple size={13} weight="bold" />
        </button>
      )}

      {/* Resize handles — only on a selected item (showing them on hover put
          chrome on every card you passed), never on a collapsed comment pin, a
          locked item, or a card inside a multi-selection (the selection box
          has its own). On a label they scale the type. Four corners plus a bar
          on each side: each pins the side opposite it. The visible mark is
          small and sits just outside the card edge; the hit area around it is
          larger than it looks. */}
      {!panMode && selected && !inMulti && !collapsed && !item.locked && !(isLabel && editing) && (
        <>
          {CORNERS.map(({ dir, left, top, cursor }) => (
            <div
              key={dir}
              onMouseDown={(e) => startResize(e, dir)}
              title={resizeHint}
              className="absolute z-20 w-5 h-5 grid place-items-center"
              style={{ left, top, transform: 'scale(var(--control-inv-zoom, 1)) translate(-50%, -50%)', transformOrigin: 'top left', cursor }}
            >
              <span className="w-2 h-2 rounded-[2px]" style={{ background: 'var(--bg)', border: '1.5px solid var(--accent)', boxShadow: '0 1px 2px rgba(0,0,0,0.18)' }} />
            </div>
          ))}
          {SIDES.map(({ dir, left, top }) => (
            <div
              key={dir}
              onMouseDown={(e) => startResize(e, dir)}
              title={resizeHint}
              className="absolute z-20 w-4 h-7 grid place-items-center"
              style={{ left, top, transform: 'scale(var(--control-inv-zoom, 1)) translate(-50%, -50%)', transformOrigin: 'top left', cursor: 'ew-resize' }}
            >
              <span className="w-[5px] h-3.5 rounded-full" style={{ background: 'var(--bg)', border: '1.5px solid var(--accent)', boxShadow: '0 1px 2px rgba(0,0,0,0.18)' }} />
            </div>
          ))}
        </>
      )}

      {/* Which resize you're getting, named while you do it — the three
          gestures are only discoverable if the card says which one it heard.
          Counter-scaled like the rest of the on-card chrome. */}
      {sizing && (
        <div
          className="absolute -top-1 left-1/2 px-1.5 py-[2px] rounded text-[10px] font-medium pointer-events-none whitespace-nowrap"
          style={{
            background: 'rgba(10,10,10,0.78)',
            color: '#f5f5f5',
            transform: 'translate(-50%, -100%) scale(var(--inv-zoom, 1))',
            transformOrigin: 'bottom center',
          }}
        >
          {sizing === 'type'
            ? `Text · ${item.fontSize || LABEL_FS}px`
            : sizing === 'crop'
            ? `Crop · ${Math.round(item.width)} × ${Math.round(item.height)}`
            : sizing === 'scale'
              ? `Scale · ${Math.round(item.width)} × ${Math.round(item.height)}`
              : `Stretch · ${Math.round(item.width)} × ${Math.round(item.height)}`}
        </div>
      )}

      {/* Link handle — drag to connect to another item. A ringed dot lifted
          clear of the top edge so it doesn't crowd the corner handles or the
          selection ring; counter-scaled like the rest of the card chrome. Not
          on comments. */}
      {!panMode && !collapsed && !item.locked && !isComment && (
        <div
          onMouseDown={startLink}
          title="Drag to connect"
          className={`absolute left-1/2 top-0 w-5 h-5 grid place-items-center cursor-pointer transition-opacity ${selected ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'}`}
          style={{ transform: 'scale(var(--control-inv-zoom, 1)) translate(-50%, -150%)', transformOrigin: 'top left' }}
        >
          <span className="w-2.5 h-2.5 rounded-full" style={{ background: 'var(--accent)', boxShadow: '0 0 0 2px var(--bg), 0 1px 3px rgba(0,0,0,0.25)' }} />
        </div>
      )}
    </div>
  )
}

// Memoised: during a drag the parent re-renders every frame as items move, but
// only the items whose `item` ref actually changed need to re-render. This keeps
// multi-select drag smooth on a busy board.
export default memo(CanvasItem)

function MissingItem({ item }) {
  return (
    <div className="w-full h-full grid place-items-center bg-surface text-center p-3 relative overflow-hidden">
      {/* cached poster frame (videos) — dimmed so the missing card still reads */}
      {item.poster && (
        <img
          src={item.poster}
          alt=""
          draggable={false}
          className="absolute inset-0 w-full h-full object-cover opacity-30 pointer-events-none select-none"
        />
      )}
      <div className="relative">
        <ImageBroken size={22} className="text-ink-3 mx-auto mb-1.5" />
        <div className="text-[10px] text-ink-3 break-all leading-tight max-w-[140px]">
          {item.label || item.path}
        </div>
      </div>
    </div>
  )
}


// Comment colours — the one place colour is allowed, for annotation clarity.
// First swatch is a neutral slate (the old warm cream washed out on a white
// card); the rest stay saturated so pinned annotations pop on the light board.
const COMMENT_COLORS = ['#8A8F98', '#D85C53', '#D89A4E', '#5FA968', '#5B8BC4', '#9B7BC4']

// Note tints — soft, paper-like sticky colours. First is plain paper (white);
// the rest are pale washes that keep ink fully legible on top.
const NOTE_COLORS = ['#ffffff', '#FEF3C7', '#FDE2E4', '#DCF3E4', '#DBEAFE', '#EDE4FB']

// Annotation comment. Collapsed → a small coloured pin (click expands it,
// handled in startDrag). Expanded → a card showing the text + a colour row;
// double-click to edit, the corner button minimises it. Typing then clicking
// away auto-minimises it; clicking anywhere outside an expanded comment also
// closes it back to a pin (and drops it if it was left empty).
function CommentItem({ item, collapsed, editing, setEditing, updateItem }) {
  const deleteItem = useCanvasStore((s) => s.deleteItem)
  const rootRef = useRef(null)
  const color = item.color || COMMENT_COLORS[0]

  // Close on outside click. Runs only while expanded. Capture phase so it
  // settles the comment before the click reaches the canvas/another item.
  useEffect(() => {
    if (collapsed) return
    const onDown = (e) => {
      // Ignore clicks anywhere on this item's wrapper — including the resize
      // handle, which sits just outside the comment's own box.
      const wrapper = rootRef.current?.closest('[role="group"]')
      if (wrapper?.contains(e.target)) return
      const ta = rootRef.current?.querySelector('textarea')
      const v = (ta ? ta.value : item.content || '').trim()
      if (v) updateItem(item.id, { content: v, collapsed: true })
      else deleteItem(item.id) // an empty annotation is just clutter — drop it
      setEditing(false)
    }
    document.addEventListener('pointerdown', onDown, true)
    return () => document.removeEventListener('pointerdown', onDown, true)
  }, [collapsed, item.id, item.content, updateItem, deleteItem, setEditing])

  if (collapsed) {
    return (
      <div
        className="w-full h-full grid place-items-center"
        style={{ background: color, color: '#0a0a0a' }}
        title={item.content || 'Comment'}
      >
        <ChatCircle size={16} weight="fill" />
      </div>
    )
  }
  const isEditing = editing || !item.content
  return (
    <div
      ref={rootRef}
      className="w-full h-full bg-surface-2 relative flex flex-col"
      style={{ borderLeft: `3px solid ${color}` }}
      onDoubleClick={(e) => {
        e.stopPropagation()
        setEditing(true)
      }}
    >
      <button
        onMouseDown={(e) => e.stopPropagation()}
        onClick={(e) => {
          e.stopPropagation()
          setEditing(false)
          updateItem(item.id, { collapsed: true })
        }}
        title="Minimise"
        aria-label="Minimise comment"
        className="absolute top-1 right-1 z-10 grid place-items-center w-5 h-5 rounded text-ink-3 hover:text-ink hover:bg-[var(--sand-hover)] transition-colors"
      >
        <Minus size={12} />
      </button>

      <div className="flex-1 min-h-0 p-2.5 pl-3">
        {isEditing ? (
          <textarea
            autoFocus
            defaultValue={item.content}
            placeholder="Comment…"
            // Only swallow the drag once the user is explicitly editing (after a
            // double-click). On a freshly-added comment the textarea is shown but
            // not "editing", so the body stays draggable — a click still focuses
            // it to type, a drag moves the comment.
            onMouseDown={(e) => editing && e.stopPropagation()}
            onBlur={(e) => {
              const v = e.target.value.trim()
              // Minimise to a pin once there's a comment (the annotation flow).
              updateItem(item.id, { content: v, collapsed: v ? true : item.collapsed })
              setEditing(false)
            }}
            className="w-full h-full resize-none bg-transparent text-[12px] leading-[1.55] text-ink pr-4 placeholder:text-ink-3"
          />
        ) : (
          <div className="w-full h-full overflow-hidden text-[12px] leading-[1.55] text-ink whitespace-pre-wrap pr-4">
            {item.content}
          </div>
        )}
      </div>

      {/* colour row */}
      <div
        className="shrink-0 flex items-center gap-1.5 px-3 pb-1.5"
        onMouseDown={(e) => e.stopPropagation()}
      >
        {COMMENT_COLORS.map((c) => (
          <button
            key={c}
            onClick={(e) => {
              e.stopPropagation()
              updateItem(item.id, { color: c })
            }}
            title="Comment colour"
            aria-label="Set comment colour"
            className="w-3 h-3 rounded-full transition-transform hover:scale-110"
            style={{
              background: c,
              boxShadow: c === color ? '0 0 0 1.5px var(--ink), 0 0 0 3px var(--surface-2)' : 'none',
            }}
          />
        ))}
      </div>
    </div>
  )
}

function NoteItem({ item, zoom = 1, editing, setEditing, updateItem }) {
  // Template slot: a dashed hint that real references replace on drop. Typing
  // into it (double-click) promotes it to an ordinary note.
  if (item.placeholder && !editing) {
    return (
      <div
        className="w-full h-full grid place-items-center text-center px-3 rounded-[inherit]"
        style={{ border: '1.5px dashed var(--border-2)', background: 'color-mix(in srgb, var(--surface) 55%, transparent)' }}
        onDoubleClick={(e) => {
          e.stopPropagation()
          updateItem(item.id, { placeholder: undefined, content: '' })
          setEditing(true)
        }}
      >
        <span className="text-ink-3 leading-snug" style={{ fontSize: Math.max(12, 8 / Math.max(0.1, zoom)) }}>{item.content || 'Drop a reference'}</span>
      </div>
    )
  }
  const tint = item.color || NOTE_COLORS[0]
  // Keep note text at a modest readable size on screen when the board is zoomed
  // out. The card itself stays at its intended canvas size and position.
  const noteFontSize = Math.max(13, 8 / Math.max(0.1, zoom))
  return (
    <div
      className="w-full h-full relative"
      style={{ background: tint }}
      onDoubleClick={(e) => {
        e.stopPropagation()
        setEditing(true)
      }}
    >
      {/* Note colours are a fixed paper palette, deliberately independent of the
          app theme (a sticky note stays the same colour under any light) — so
          its text must stay fixed dark ink too, never the theme's `--ink`
          token, which goes near-white in dark mode and would wash out to
          nothing against these light pastels. */}
      <div className="w-full h-full p-3">
        {/* data-wheel-scroll lets the canvas wheel handler yield to this element
            so a long note scrolls on wheel instead of panning/zooming the board. */}
        {editing ? (
          <textarea
            autoFocus
            defaultValue={item.content}
            data-wheel-scroll
            onBlur={(e) => {
              updateItem(item.id, { content: e.target.value })
              setEditing(false)
            }}
            onMouseDown={(e) => e.stopPropagation()}
            style={{ fontSize: noteFontSize }}
            className="w-full h-full resize-none overflow-y-auto bg-transparent text-[13px] leading-[1.6] text-[#0a0a0a]"
          />
        ) : (
          <div
            data-wheel-scroll
            style={{ fontSize: noteFontSize }}
            className="w-full h-full overflow-y-auto text-[13px] leading-[1.6] text-[#0a0a0a] whitespace-pre-wrap"
          >
            {item.content || (
              <span className="font-light text-[rgba(10,10,10,0.4)]">Double-click to write…</span>
            )}
          </div>
        )}
      </div>

      {/* Colour palette — a floating pill at the bottom, shown on hover so a
          resting note stays clean. Click a tint to recolour the note. */}
      {/* Dark frosted pill (not white) so the pale paper swatches read with clear
          contrast against it, and counter-scaled by --inv-zoom so it stays crisp
          and constant-size at any board zoom. */}
      <div
        onMouseDown={(e) => e.stopPropagation()}
        className="absolute bottom-2 left-1/2 flex items-center gap-2 px-2.5 py-1.5 rounded-full opacity-0 pointer-events-none group-hover:opacity-100 group-hover:pointer-events-auto transition-opacity duration-150"
        style={{
          background: 'rgba(24,24,27,0.82)',
          backdropFilter: 'blur(6px)',
          WebkitBackdropFilter: 'blur(6px)',
          border: '0.5px solid rgba(255,255,255,0.16)',
          boxShadow: 'var(--shadow-soft)',
          transform: 'translateX(-50%) scale(var(--inv-zoom, 1))',
          transformOrigin: 'bottom center',
        }}
      >
        {NOTE_COLORS.map((c) => (
          <button
            key={c}
            onClick={(e) => {
              e.stopPropagation()
              updateItem(item.id, { color: c })
            }}
            title="Note colour"
            aria-label="Set note colour"
            className="w-4 h-4 rounded-full transition-transform hover:scale-110"
            style={{
              background: c,
              border: '0.5px solid rgba(0,0,0,0.15)',
              boxShadow: c === tint ? '0 0 0 1.5px #ffffff, 0 0 0 3px rgba(24,24,27,0.9)' : 'none',
            }}
          />
        ))}
      </div>
    </div>
  )
}

// Label — bare text on the board, like a floating topic in Xmind: no card, no
// fixed size. The item's width/height follow the rendered text (measured off a
// mirror of the text, in canvas px since it sits inside the scaled layer) so
// selection, frames, Tidy and connectors all see the label's real extent. The
// size sync skips history: it's a consequence of the edit, not a separate step.
// Enter commits (Shift+Enter for a new line); an empty label removes itself.
function LabelItem({ item, editing, setEditing, updateItem }) {
  const deleteItem = useCanvasStore((s) => s.deleteItem)
  const discardItem = useCanvasStore((s) => s.discardItem)
  const [draft, setDraft] = useState(item.content || '')
  const measureRef = useRef(null)
  const shown = editing ? draft : item.content || ''
  // Bumped once web fonts finish loading: a label measured in the fallback
  // font on a cold start would otherwise keep that (wrong) box.
  const [fontsTick, setFontsTick] = useState(0)
  useEffect(() => {
    let live = true
    document.fonts?.ready.then(() => live && setFontsTick((t) => t + 1))
    return () => { live = false }
  }, [])

  // Only when the text (or font) can have changed — reading offsetWidth forces
  // a layout, which mustn't happen for every label on every zoom step.
  useLayoutEffect(() => {
    const el = measureRef.current
    if (!el) return
    const w = Math.ceil(el.offsetWidth)
    const h = Math.ceil(el.offsetHeight)
    const cur = useCanvasStore.getState().items.find((it) => it.id === item.id)
    if (cur && (w !== cur.width || h !== cur.height)) updateItem(item.id, { width: w, height: h })
  }, [shown, editing, fontsTick, item.fontSize, item.id, updateItem])

  const commit = (value) => {
    const v = value.replace(/\s+$/, '')
    setEditing(false)
    // Cleared: a never-written label leaves no trace (nor an undo step); one
    // that had text is a real delete, undoable like any other.
    if (!v.trim()) (item.content ? deleteItem(item.id) : discardItem(item.id))
    else if (v !== item.content) {
      // A fresh label's first text rides on its creation's undo step, so one
      // Ctrl Z removes it rather than first blanking it.
      if (item.content) useCanvasStore.getState().pushHistory()
      updateItem(item.id, { content: v })
    }
  }

  // Padding and the minimum width are in em so the whole label scales as one
  // with its type size (see the label branch of startResize).
  const text = 'font-medium leading-[1.35] tracking-[-0.01em] px-[0.45em] py-[0.22em] whitespace-pre'
  const fs = { fontSize: item.fontSize || LABEL_FS }
  return (
    <div
      style={fs}
      className="relative w-max h-max"
      onDoubleClick={(e) => {
        e.stopPropagation()
        setDraft(item.content || '')
        setEditing(true)
      }}
    >
      {/* The mirror: drives the item size, and is what you see when not editing.
          A trailing newline needs a character after it to take up a line. */}
      <div
        ref={measureRef}
        className={`${text} min-w-[2.7em] text-ink select-none`}
        style={{ visibility: editing ? 'hidden' : 'visible' }}
      >
        {shown || (editing ? 'Label' : '')}
        {shown.endsWith('\n') ? ' ' : ''}
      </div>
      {editing && (
        <textarea
          autoFocus
          value={draft}
          placeholder="Label"
          rows={1}
          spellCheck={false}
          onChange={(e) => setDraft(e.target.value)}
          onFocus={(e) => e.target.select()}
          onMouseDown={(e) => e.stopPropagation()}
          onKeyDown={(e) => {
            if ((e.key === 'Enter' && !e.shiftKey) || e.key === 'Escape') {
              e.preventDefault()
              e.currentTarget.blur()
            }
          }}
          onBlur={(e) => commit(e.target.value)}
          className={`${text} absolute inset-0 w-full h-full resize-none overflow-hidden bg-transparent outline-none text-ink placeholder:text-ink-3`}
        />
      )}
    </div>
  )
}

