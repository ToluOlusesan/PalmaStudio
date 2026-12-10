import { useEffect, useCallback, useRef, useState, useMemo } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { Minus, Plus, ArrowsIn, Crop, Play, Pause, FilmSlate, ArrowLineUp, ArrowLineDown, Copy, Clipboard, ArrowCounterClockwise, Trash, FolderOpen, LinkSimple, Export, ArrowRight, ArrowsLeftRight, SelectionPlus, SelectionSlash, AlignLeft, AlignRight, AlignTop, AlignBottom, AlignCenterHorizontal, AlignCenterVertical, Rows, Columns, Lock, LockOpen, TextT, Hand, GridFour, Kanban, ArrowsHorizontal, CopySimple, Palette, Check, LinkBreak, Eyedropper } from '@phosphor-icons/react'
import { useCanvasStore, GROUP_COLORS, FRAME_SWATCHES, groupBoxes as frameBounds } from '../../store/canvasStore.js'
import { useStoryboardStore } from '../../store/storyboardStore.js'
import { useProjectStore } from '../../store/projectStore.js'
import { useSessionStore } from '../../store/sessionStore.js'
import { useCanvas, ZOOM_MIN, ZOOM_MAX } from '../../hooks/useCanvas.js'
import { useDrop } from '../../hooks/useDrop.js'
import { useTauriDrop } from '../../hooks/useTauriDrop.js'
import { snapToGrid, tidyClusters, captureVideoPoster, loadImageSize, fitImageBox } from '../../utils/canvasUtils.js'
import { kindFromName, isImageType, isVideoType, basename, isGifItem } from '../../utils/pathUtils.js'
import { hasCrop } from '../../utils/cropGeometry.js'
import { revealInFolder, pickFile, isDiskPath, toAssetUrl, isElectron, saveDataUrl, copyAsset, saveAsset, desktopPathForFile, persistImage, openExternalUrl } from '../../utils/platform.js'
import { exportBoardImage, boardToPdfDataUri } from '../../utils/captureBoard.js'
import { setItemClipboard, getItemClipboard, getItemClipboardSignature } from '../../utils/itemClipboard.js'
import { copyItemsToClipboard } from '../../utils/systemClipboard.js'
import { appendBoardItem, landBoardItem } from '../../utils/boardOps.js'
import { uid } from '../../utils/id.js'
import CanvasItem from './CanvasItem.jsx'
import ImagePalette from './ImagePalette.jsx'
import { batchMinScale, scaleBatch, SWATCH_RATIO } from '../../utils/scaleItems.js'
import { FRAME_GAP } from '../../utils/frameLayout.js'
import Connectors from './Connectors.jsx'
import CanvasToolbar, { ToolDock } from './CanvasToolbar.jsx'
import MediaLightbox from '../../components/MediaLightbox.jsx'
import ContextMenu from '../../components/ContextMenu.jsx'

// The Board: an infinite canvas. The creative inbox — messy
// by design. Pan (space/middle-drag or Pan tool), zoom (wheel), drop files,
// paste screenshots, double-click for a label (right-click for a note). Grid Snap is always on; Tidy and
// Breathe are one-shot layout actions with single-level Ctrl/Cmd+Z undo.
// Give a copied set of items fresh groupIds so duplicates/pastes form their own
// independent groups instead of silently merging into the originals.
// Copies also drop `paletteOf`: a copied swatch row is its own row, not one a
// later "save palette" on the source picture should replace.
const remapGroupIds = (arr) => {
  const map = new Map()
  return arr.map((orig) => {
    const { paletteOf, ...it } = orig // eslint-disable-line no-unused-vars
    if (!it.groupId) return it
    if (!map.has(it.groupId)) map.set(it.groupId, uid('group'))
    return { ...it, groupId: map.get(it.groupId) }
  })
}

export default function DumpBoard({
  emptyHint = 'Drag images, videos, or paste anything here',
  tools = null,
  onOpenExport,
}) {
  const items = useCanvasStore((s) => s.items)
  const selectedIds = useCanvasStore((s) => s.selectedIds)
  const tool = useCanvasStore((s) => s.tool)
  const addItem = useCanvasStore((s) => s.addItem)
  const addItems = useCanvasStore((s) => s.addItems)
  const clearSelection = useCanvasStore((s) => s.clearSelection)
  const setSelection = useCanvasStore((s) => s.setSelection)
  const applyPositions = useCanvasStore((s) => s.applyPositions)
  const pushHistory = useCanvasStore((s) => s.pushHistory)
  const undo = useCanvasStore((s) => s.undo)
  const redo = useCanvasStore((s) => s.redo)
  const moveBy = useCanvasStore((s) => s.moveBy)
  const deleteItems = useCanvasStore((s) => s.deleteItems)
  const group = useCanvasStore((s) => s.group)
  const ungroup = useCanvasStore((s) => s.ungroup)
  const removeFromGroup = useCanvasStore((s) => s.removeFromGroup)
  const renameGroup = useCanvasStore((s) => s.renameGroup)
  const setGroupLayout = useCanvasStore((s) => s.setGroupLayout)
  const setGroupColor = useCanvasStore((s) => s.setGroupColor)
  const alignSelected = useCanvasStore((s) => s.alignSelected)
  const distributeSelected = useCanvasStore((s) => s.distributeSelected)
  const toggleLock = useCanvasStore((s) => s.toggleLock)
  const dropTargetGroupId = useCanvasStore((s) => s.dropTargetGroupId)
  const draggingItems = useCanvasStore((s) => s.draggingItems)
  const edges = useCanvasStore((s) => s.edges)
  const selectedEdgeId = useCanvasStore((s) => s.selectedEdgeId)
  const linking = useCanvasStore((s) => s.linking)
  const selectEdge = useCanvasStore((s) => s.selectEdge)
  const removeEdge = useCanvasStore((s) => s.removeEdge)
  const breakLinks = useCanvasStore((s) => s.breakLinks)

  const deleteItem = useCanvasStore((s) => s.deleteItem)
  const bringToFront = useCanvasStore((s) => s.bringToFront)
  const sendToBack = useCanvasStore((s) => s.sendToBack)
  const updateItem = useCanvasStore((s) => s.updateItem)

  const projects = useProjectStore((s) => s.projects)
  const sessionId = useSessionStore((s) => s.session?.id)

  const {
    canvasRef, panX, panY, zoom, spaceDown, isPanning, interacting, handleMouseDown,
    zoomTo, zoomIn, zoomOut, zoomToFit, zoomToSelection,
  } = useCanvas()
  const drop = useDrop(canvasRef)
  const tauriDrop = useTauriDrop(canvasRef, drop.toCanvas) // real paths under desktop
  const isDraggingFiles = drop.isDragging || tauriDrop.isDragging

  const [menu, setMenu] = useState(null) // { x, y, item } right-click context menu
  const [marquee, setMarquee] = useState(null) // { x0,y0,x1,y1 } rubber-band (screen coords)
  const [showHelp, setShowHelp] = useState(false) // shortcuts cheat-sheet overlay
  const [picker, setPicker] = useState(null) // { mode:'move'|'copy', items } project picker
  const [toast, setToast] = useState(null) // transient confirmation
  const [viewer, setViewer] = useState(null) // image opened from the canvas
  const toastTimer = useRef(null)
  const lastNudge = useRef(0) // coalesces rapid arrow-key nudges into one undo step

  const flashToast = useCallback((msg) => {
    setToast(msg)
    if (toastTimer.current) clearTimeout(toastTimer.current)
    toastTimer.current = setTimeout(() => setToast(null), 2400)
  }, [])
  useEffect(() => () => toastTimer.current && clearTimeout(toastTimer.current), [])

  // Promote images/clips to the Storyboard, where each lands as the next shot in
  // the sequence. Only media can be a panel — a note has no frame to fill — so
  // the toast reports what actually went, not what was selected.
  const sendToStoryboard = useCallback(
    (its) => {
      const media = (its || []).filter((it) => it.type === 'image' || it.type === 'video')
      if (!media.length) return flashToast('Only images and clips can be storyboard panels')
      media.forEach((it) => useStoryboardStore.getState().sendToStoryboard(it))
      flashToast(`Sent ${media.length} to Storyboard`)
    },
    [flashToast]
  )

  const panMode = spaceDown || tool === 'pan'

  // Bounding box + frame colour per group (canvas coords) for the group outline,
  // plus the set of groups that currently have a selected member (drawn brighter).
  // While members are dragged, a frame keeps the shape it had before the drag
  // (unless the whole frame is moving), so you can see whether a drop lands
  // inside it — the same bounds the drop itself is judged by.
  const dragFrom = useCanvasStore((s) => s.dragFrom)
  const storeGliding = useCanvasStore((s) => s.gliding)
  const groupBoxes = useMemo(() => {
    const held = dragFrom ? frameBounds(items, null, dragFrom) : null
    const m = new Map()
    for (const it of items) {
      if (!it.groupId) continue
      const g = m.get(it.groupId)
      if (g) g.count++
      if (g) {
        g.minX = Math.min(g.minX, it.x)
        g.minY = Math.min(g.minY, it.y)
        g.maxX = Math.max(g.maxX, it.x + it.width)
        g.maxY = Math.max(g.maxY, it.y + it.height)
      } else {
        m.set(it.groupId, {
          minX: it.x,
          minY: it.y,
          maxX: it.x + it.width,
          maxY: it.y + it.height,
          color: it.groupColor,
          name: it.groupName || '',
          layout: it.groupLayout || 'free',
          count: 1,
        })
      }
    }
    return [...m.entries()].map(([id, b]) => ({ id, ...b, ...(held?.get(id) || {}) }))
  }, [items, dragFrom])

  const selectedGroupIds = useMemo(() => {
    const sel = new Set(selectedIds)
    const out = new Set()
    for (const it of items) if (it.groupId && sel.has(it.id)) out.add(it.groupId)
    return out
  }, [items, selectedIds])

  // Bounding box of the current multi-selection (canvas coords), plus the group
  // and lock state the floating toolbar needs. null for 0/1 selected.
  const selection = useMemo(() => {
    const sel = items.filter((it) => selectedIds.includes(it.id))
    const oneFrame = sel.length === 1 && sel[0].groupId && !items.some((it) => it.groupId === sel[0].groupId && it.id !== sel[0].id)
    if (sel.length < 2 && !oneFrame) return null
    let minX = Infinity
    let minY = Infinity
    let maxX = -Infinity
    let maxY = -Infinity
    for (const it of sel) {
      minX = Math.min(minX, it.x)
      minY = Math.min(minY, it.y)
      maxX = Math.max(maxX, it.x + it.width)
      maxY = Math.max(maxY, it.y + it.height)
    }
    const groupIds = new Set(sel.map((it) => it.groupId).filter(Boolean))
    const grouped = groupIds.size === 1 && sel.every((it) => it.groupId)
    return {
      minX,
      minY,
      maxX,
      maxY,
      count: sel.length,
      grouped,
      groupId: grouped ? [...groupIds][0] : null,
      layout: grouped ? sel[0].groupLayout || 'free' : null,
      allLocked: sel.every((it) => it.locked),
    }
  }, [items, selectedIds])

  // What the palette strip samples: a lone selected picture, or a frame picked
  // as a whole (its pictures together). Null otherwise.
  const paletteTarget = useMemo(() => {
    const isPic = (it) => (it.type === 'image' && it.src && !it.missing) || (it.type === 'video' && it.poster && !it.missing)
    const sel = items.filter((it) => selectedIds.includes(it.id))
    if (sel.length === 1 && isPic(sel[0]) && !sel[0].placeholder) {
      const it = sel[0]
      return { key: it.id, srcs: [it.type === 'video' ? it.poster : it.src], box: { minX: it.x, minY: it.y, maxX: it.x + it.width, maxY: it.y + it.height }, pad: 0 }
    }
    if (selection?.grouped) {
      const members = items.filter((it) => it.groupId === selection.groupId)
      if (members.length !== sel.length) return null
      const pics = members.filter(isPic)
      if (!pics.length) return null
      return {
        key: selection.groupId,
        frame: true,
        srcs: pics.map((it) => (it.type === 'video' ? it.poster : it.src)),
        box: { minX: selection.minX - FRAME_PAD, minY: selection.minY - FRAME_PAD, maxX: selection.maxX + FRAME_PAD, maxY: selection.maxY + FRAME_PAD },
      }
    }
    return null
  }, [items, selectedIds, selection])
  const savedForTarget = useMemo(
    () => (paletteTarget ? items.filter((it) => it.type === 'swatch' && it.paletteOf === paletteTarget.key).map((it) => it.color || '') : []),
    [items, paletteTarget]
  )

  // Group / connector whose label is being edited inline (screen-space overlay).
  const [editingGroup, setEditingGroup] = useState(null)
  // A selection-box (or frame-edge) scale is in progress — hides the toolbar.
  const [boxSizing, setBoxSizing] = useState(false)

  // Drag a frame by its title: selects every member and moves them as one, one
  // undo step. A click without movement just selects the frame.
  const startFrameDrag = useCallback((e, groupId) => {
    if (e.button !== 0) return
    e.stopPropagation()
    const st = useCanvasStore.getState()
    const ids = st.items.filter((it) => it.groupId === groupId && !it.locked).map((it) => it.id)
    st.setSelection(st.items.filter((it) => it.groupId === groupId).map((it) => it.id))
    let lastX = e.clientX
    let lastY = e.clientY
    let moved = false
    const move = (ev) => {
      const z = useCanvasStore.getState().zoom
      const dx = (ev.clientX - lastX) / z
      const dy = (ev.clientY - lastY) / z
      if (!moved && Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < 3) return
      if (!moved) {
        moved = true
        useCanvasStore.getState().pushHistory()
        useCanvasStore.getState().setDraggingItems(true)
      }
      lastX = ev.clientX
      lastY = ev.clientY
      useCanvasStore.getState().moveBy(ids, dx, dy)
    }
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      if (!moved) return
      const s2 = useCanvasStore.getState()
      s2.setDraggingItems(false)
      // Land on the grid like an item drag does.
      s2.updateItems(s2.items.filter((it) => ids.includes(it.id)).map((it) => ({ id: it.id, x: snapToGrid(it.x), y: snapToGrid(it.y) })))
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }, [])
  const [editingEdge, setEditingEdge] = useState(null)

  // id → item lookup for resolving connector endpoints.
  const itemById = useMemo(() => new Map(items.map((it) => [it.id, it])), [items])

  const [animating, setAnimating] = useState(false)
  const animTimer = useRef(null)

  // Apply new positions on the next frame (so the 300ms transition is already
  // active when left/top change), then drop the transition after it settles.
  const animateTo = useCallback(
    (positions) => {
      if (!positions || positions.length === 0) return
      setAnimating(true)
      requestAnimationFrame(() => applyPositions(positions))
      if (animTimer.current) clearTimeout(animTimer.current)
      animTimer.current = setTimeout(() => setAnimating(false), 360)
    },
    [applyPositions]
  )

  // Run a store mutation with the glide transition armed (frame layouts).
  const glide = useCallback((fn) => {
    setAnimating(true)
    requestAnimationFrame(fn)
    if (animTimer.current) clearTimeout(animTimer.current)
    animTimer.current = setTimeout(() => setAnimating(false), 360)
  }, [])

  const centreOfViewport = useCallback(() => {
    const el = canvasRef.current
    const rect = el?.getBoundingClientRect()
    if (!rect) return { x: 80, y: 80 }
    return drop.toCanvas(rect.left + rect.width / 2, rect.top + rect.height / 2)
  }, [canvasRef, drop])

  const addNote = useCallback(
    (at) => {
      const p = at || centreOfViewport()
      addItem({
        type: 'note',
        content: '',
        x: snapToGrid(p.x - 60),
        y: snapToGrid(p.y - 40),
        width: 150,
        height: 118,
      })
    },
    [addItem, centreOfViewport]
  )

  // Label: bare text on the board (an Xmind-style floating topic). It opens
  // ready to type and sizes itself to its text (see LabelItem in CanvasItem).
  // `at` is where the label's centre should land.
  const addLabel = useCallback(
    (at) => {
      const p = at || centreOfViewport()
      addItem({ type: 'label', content: '', x: Math.round(p.x - 40), y: Math.round(p.y - 17), width: 80, height: 34, autoEdit: true })
    },
    [addItem, centreOfViewport]
  )

  // Duplicate a frame as a new direction beside it ("Mood" → "Mood B").
  const duplicateFrame = useCallback((groupId) => {
    const st = useCanvasStore.getState()
    const members = st.items.filter((it) => it.groupId === groupId)
    if (!members.length) return
    const maxX = Math.max(...members.map((m) => m.x + m.width))
    const minX = Math.min(...members.map((m) => m.x))
    const base = (members[0].groupName || 'Direction').replace(/\s+[A-Z]$/, '')
    const taken = new Set(st.items.map((it) => it.groupName).filter(Boolean))
    let letter = 'B'
    while (taken.has(`${base} ${letter}`)) letter = String.fromCharCode(letter.charCodeAt(0) + 1)
    const gid = uid('group')
    const used = new Set(st.items.map((it) => it.groupColor))
    const color = GROUP_COLORS.find((c) => !used.has(c)) || GROUP_COLORS[(GROUP_COLORS.indexOf(members[0].groupColor) + 1) % GROUP_COLORS.length]
    const dx = maxX - minX + 96
    st.addItems(members.map(({ id, zIndex, ...rest }) => ({ ...rest, x: rest.x + dx, groupId: gid, groupName: `${base} ${letter}`, groupColor: color }))) // eslint-disable-line no-unused-vars
    glide(() => useCanvasStore.getState().clearFrameOverlap(gid))
  }, [glide])

  // Open frame-colour popover: { id, at: 'title' | 'toolbar' }. It anchors to
  // whichever control opened it, so the toolbar route still shows when the
  // frame's title chip is scrolled off screen.
  const [colorPop, setColorPop] = useState(null)
  const toggleColorPop = (id, at) => setColorPop((cur) => (cur?.id === id && cur.at === at ? null : { id, at }))

  // ---- Palette ------------------------------------------------------------
  // Colours live on the board as swatches: circles with their hex. Two ways in:
  // the eyedropper (any pixel on screen, in or out of Palma), and the palette
  // strip that appears under a selected picture or frame (see ImagePalette).
  const SWATCH = 56
  const SWATCH_H = Math.round(SWATCH * SWATCH_RATIO) // circle + its hex
  const SWATCH_GAP = 14 // between eyedropper picks
  const lastPick = useRef(null) // where the previous eyedropper swatch landed

  const pickColour = useCallback(async () => {
    if (typeof window.EyeDropper !== 'function') {
      flashToast('The eyedropper isn\'t available here')
      return
    }
    let hex
    try {
      hex = (await new window.EyeDropper().open())?.sRGBHex
    } catch {
      return // Esc / cancelled
    }
    if (!hex) return
    // Picks run left to right in a row while you keep sampling; a fresh row
    // starts at the viewport centre when the last swatch has gone.
    const st = useCanvasStore.getState()
    const prev = lastPick.current && st.items.find((it) => it.id === lastPick.current)
    const c = centreOfViewport()
    const x = prev ? prev.x + prev.width + SWATCH_GAP : Math.round(c.x - SWATCH / 2)
    const y = prev ? prev.y : Math.round(c.y - SWATCH / 2)
    const [id] = st.addItems([{ type: 'swatch', color: hex.toLowerCase(), x, y, width: SWATCH, height: SWATCH_H }])
    lastPick.current = id
  }, [centreOfViewport, flashToast])

  // Save palette colours as swatches, collected in a palette frame (a Row
  // frame named after its source) under the picture or frame they came from.
  // Each source keeps one palette frame, found through the swatches'
  // `paletteOf`: a new colour joins it (if it isn't there already) and the row
  // re-flows; Save all refills it. The source stays selected so you can keep
  // picking. One undo step.
  const saveSwatches = useCallback((target, colours, replace = false) => {
    const st = useCanvasStore.getState()
    const row = st.items.filter((it) => it.type === 'swatch' && it.paletteOf === target.key)
    const have = new Set(row.map((it) => (it.color || '').toLowerCase()))
    const fresh = replace ? colours : colours.filter((c) => !have.has(c.toLowerCase()))
    if (!fresh.length) return
    const step = SWATCH + FRAME_GAP
    // The palette frame to add to: the one the existing swatches still sit in.
    const home = !replace && row.find((it) => it.groupId)
    let frame
    let x0
    let y0
    if (home) {
      frame = { groupId: home.groupId, groupName: home.groupName, groupColor: home.groupColor, groupLayout: home.groupLayout }
      const mates = st.items.filter((it) => it.groupId === home.groupId)
      x0 = Math.max(...mates.map((it) => it.x + it.width)) + FRAME_GAP
      y0 = Math.min(...mates.map((it) => it.y))
    } else {
      // A new palette frame starts under its source — under the whole frame
      // when the source is a framed picture — leaving room for its own title
      // chip, then steps down until it clears whatever is already there.
      const member = !target.frame && st.items.find((it) => it.id === target.key)
      const srcFrame = target.frame ? target.key : member?.groupId
      const srcBox = srcFrame && frameBounds(st.items).get(srcFrame)
      const bottom = srcBox ? srcBox.maxY + FRAME_PAD : target.box.maxY
      const srcName = srcFrame ? st.items.find((it) => it.groupId === srcFrame)?.groupName : ''
      frame = { groupId: uid('group'), groupName: srcName ? `${srcName} palette` : 'Palette', groupColor: '#8A8A8A', groupLayout: 'row' }
      x0 = target.box.minX + FRAME_PAD
      y0 = bottom + 96
      const w = fresh.length * step + FRAME_PAD * 2
      const keep = new Set(replace ? row.map((it) => it.id) : [])
      // Clear of other items and frames, padding and title chip included.
      const blocked = (y) =>
        st.items.some((it) => {
          if (keep.has(it.id)) return false
          const pad = it.groupId ? FRAME_PAD : 0
          return it.x - pad < x0 - FRAME_PAD + w && it.x + it.width + pad > x0 - FRAME_PAD &&
            it.y - pad - 36 < y + SWATCH_H + FRAME_PAD + 24 && it.y + it.height + pad > y - FRAME_PAD - 36
        })
      for (let n = 0; n < 60 && blocked(y0); n++) y0 += 24
    }
    const parts = fresh.map((hex, i) => ({
      type: 'swatch',
      color: hex.toLowerCase(),
      paletteOf: target.key,
      x: Math.round(x0 + i * step),
      y: Math.round(y0),
      width: SWATCH,
      height: SWATCH_H,
      ...frame,
    }))
    // Save all refills the frame in place, so the old swatches go with it.
    st.replaceItems(replace ? row.map((it) => it.id) : [], parts, { select: false })
    useCanvasStore.getState().arrangeGroup(frame.groupId)
  }, [])

  // Photo / Video toolbar buttons → add media at the viewport centre (snapped).
  // Persist the file so it survives a reload — the same path the drag-drop intake
  // uses: reference the real disk path on desktop, otherwise embed the image as a
  // data URL. Previously these picker uploads used a session-scoped blob: URL, so
  // they came back "missing" after a restart (the bug testers hit).
  const addFiles = useCallback(
    (files) => {
      const p = centreOfViewport()
      // Captured now, before any await below — see landBoardItem.
      const uploadProjectId = useSessionStore.getState().session?.id
      ;[...files].forEach(async (file, i) => {
        const kind = isImageType(file.type)
          ? 'image'
          : isVideoType(file.type)
            ? 'video'
            : kindFromName(file.name)
        if (kind === 'note') return
        const isImg = kind === 'image'

        const diskPath = desktopPathForFile(file)
        let src
        let path
        if (diskPath) {
          src = await toAssetUrl(diskPath)
          path = diskPath
        } else if (isImg) {
          // Web (no disk path): embed as a data URL so it persists in the session.
          const folder = useSessionStore.getState().session?.folder || ''
          const ext = (file.name.split('.').pop() || 'png').toLowerCase()
          const saved = await persistImage(folder, `assets/up_${uid('img')}.${ext}`, file)
          src = saved.src
          path = saved.path
        } else {
          // Web video — no way to persist the bytes; keep the live object URL.
          src = URL.createObjectURL(file)
          path = file.name
        }

        const { liveId } = landBoardItem(uploadProjectId, {
          type: kind,
          src,
          path,
          label: diskPath ? basename(diskPath) : file.name,
          x: snapToGrid(p.x + i * 26),
          y: snapToGrid(p.y + i * 26),
          width: isImg ? 180 : 220,
          height: isImg ? 226 : 140,
          missing: false,
          ...(kind === 'video' ? { pinnedFrames: [], sequences: [] } : {}),
        })
        if (liveId && isImg) {
          loadImageSize(src).then((d) => d && updateItem(liveId, fitImageBox(d.w, d.h)))
        }
        if (liveId && kind === 'video') {
          captureVideoPoster(src).then((poster) => poster && updateItem(liveId, { poster }))
        }
      })
    },
    [updateItem, centreOfViewport]
  )

  // Tidy: pack content into rows that fit the visible width. Snapshot for undo
  // first. Relationships are preserved — items joined by a connector, or sharing
  // a group, move together as one rigid block (keeping their internal layout and
  // arrows intact).
  const handleTidy = useCallback(() => {
    const state = useCanvasStore.getState()
    const cur = state.items
    if (cur.length === 0) return
    pushHistory()
    const width = canvasRef.current?.clientWidth || 1000

    const positions = tidyClusters(cur, state.edges, width, state.zoom)

    animateTo(positions)
  }, [animateTo, pushHistory, canvasRef])

  // Paste selected items (from Palma's own clipboard) offset off the originals.
  const pasteInternalOffset = useCallback(() => {
    const clip = getItemClipboard()
    if (!clip.length) return false
    addItems(remapGroupIds(clip).map((it) => ({ ...it, x: snapToGrid(it.x + 24), y: snapToGrid(it.y + 24) })))
    return true
  }, [addItems])

  // Ctrl/⌘+V is the single paste path. It reconciles two clipboards:
  //   • Palma's internal item clipboard (rich — groups, positions, disk refs)
  //   • the real OS clipboard (images, URLs, text from any app)
  // Priority: an OS image always pastes as an image (so external screenshots and
  // copied images just work); otherwise, if the OS text matches the signature of
  // Palma's last copy (or the OS clipboard is empty) we do the rich internal
  // paste; any other external text becomes a URL image or a note.
  useEffect(() => {
    const onPaste = (e) => {
      const t = document.activeElement
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return
      e.preventDefault()

      const rect = canvasRef.current?.getBoundingClientRect()
      const center = rect ? { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 } : null

      const hasImage = [...(e.clipboardData?.items || [])].some((it) => it.type.startsWith('image/'))
      if (hasImage) {
        drop.handlePaste(e, center)
        return
      }

      const osText = (e.clipboardData?.getData('text/plain') || '').trim()
      const clip = getItemClipboard()
      const sig = getItemClipboardSignature()

      // Our own copy: OS text mirrors the signature, or the OS clipboard is bare.
      if (clip.length && ((sig && osText === sig) || !osText)) {
        pasteInternalOffset()
        return
      }
      // External text / URL → let the drop handler turn it into an item.
      if (osText) {
        drop.handlePaste(e, center)
        return
      }
      // Nothing external and nothing mirrored — fall back to internal items.
      pasteInternalOffset()
    }
    window.addEventListener('paste', onPaste)
    return () => window.removeEventListener('paste', onPaste)
  }, [canvasRef, drop, pasteInternalOffset])

  // Board-wide keyboard: undo/redo, select-all, delete, nudge, deselect.
  // Ignored while typing in a field or note.
  useEffect(() => {
    const ARROWS = {
      ArrowUp: [0, -1],
      ArrowDown: [0, 1],
      ArrowLeft: [-1, 0],
      ArrowRight: [1, 0],
    }
    const onKey = (e) => {
      const t = document.activeElement
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return
      const mod = e.ctrlKey || e.metaKey
      const key = e.key.toLowerCase()
      const sel = useCanvasStore.getState().selectedIds

      if (mod && key === 'z') {
        e.preventDefault()
        e.shiftKey ? redo() : undo()
        return
      }
      if (mod && key === 'y') {
        e.preventDefault()
        redo()
        return
      }
      if (mod && key === 'a') {
        e.preventDefault()
        setSelection(useCanvasStore.getState().items.map((it) => it.id))
        return
      }
      // Copy canvas items to Palma's clipboard AND mirror to the OS clipboard so
      // they can be pasted into other apps. Paste itself is handled by the
      // window `paste` event (which can read the real OS clipboard). Let the
      // native copy proceed (no preventDefault) so text in a note still copies.
      if (mod && key === 'c') {
        if (sel.length) {
          const picked = useCanvasStore.getState().items.filter((it) => sel.includes(it.id))
          setItemClipboard(picked)
          copyItemsToClipboard(picked)
        }
        return
      }
      if (mod && key === 'd') {
        if (sel.length) {
          e.preventDefault()
          const cur = useCanvasStore.getState().items
          const picked = cur.filter((it) => sel.includes(it.id))
          addItems(
            remapGroupIds(
              picked.map(({ id, zIndex, ...rest }) => ({
                ...rest,
                x: snapToGrid(rest.x + 24),
                y: snapToGrid(rest.y + 24),
              }))
            )
          )
        }
        return
      }
      // Group / ungroup the selection.
      if (mod && key === 'g') {
        e.preventDefault()
        if (e.shiftKey) ungroup(sel)
        else if (sel.length) group(sel)
        return
      }
      // Lock / unlock the selection.
      if (mod && key === 'l') {
        if (sel.length) {
          e.preventDefault()
          toggleLock(sel)
        }
        return
      }
      // Send the selection to the Storyboard, in selection order.
      if (mod && key === 'b') {
        if (sel.length) {
          e.preventDefault()
          sendToStoryboard(useCanvasStore.getState().items.filter((it) => sel.includes(it.id)))
        }
        return
      }
      if (e.key === '?') {
        e.preventDefault()
        setShowHelp((v) => !v)
        return
      }
      if (e.key === 'Delete' || e.key === 'Backspace') {
        const edgeId = useCanvasStore.getState().selectedEdgeId
        if (edgeId) {
          e.preventDefault()
          removeEdge(edgeId)
        } else if (sel.length) {
          e.preventDefault()
          deleteItems(sel)
        }
        return
      }
      // I: eyedropper — sample any pixel on screen into a swatch.
      if (!mod && !e.shiftKey && !e.altKey && key === 'i') {
        if (menu || viewer || picker || document.querySelector('[role="dialog"], [aria-modal="true"]')) return
        e.preventDefault()
        pickColour()
        return
      }
      // Pointer modes: V select, H pan. Not while a modal / menu / viewer is up.
      if (!mod && !e.shiftKey && !e.altKey && (key === 'v' || key === 'h')) {
        if (menu || viewer || picker || document.querySelector('[role="dialog"], [aria-modal="true"]')) return
        useCanvasStore.getState().setTool(key === 'v' ? 'select' : 'pan')
        return
      }
      if (e.key === 'Escape') {
        if (showHelp) setShowHelp(false)
        else if (useCanvasStore.getState().selectedEdgeId) selectEdge(null)
        else if (sel.length) clearSelection()
        return
      }
      if (ARROWS[e.key] && sel.length) {
        e.preventDefault()
        const [ux, uy] = ARROWS[e.key]
        const step = e.shiftKey ? 1 : 24 // grid cell by default, 1px fine-nudge with Shift
        // Coalesce a burst of nudges into a single undo step.
        const now = Date.now()
        if (now - lastNudge.current > 500) pushHistory()
        lastNudge.current = now
        moveBy(sel, ux * step, uy * step)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [undo, redo, setSelection, deleteItems, clearSelection, moveBy, pushHistory, addItems, group, ungroup, toggleLock, removeEdge, selectEdge, showHelp, sendToStoryboard, pickColour])

  // Empty-canvas hit test. The inner transformed layer (canvasBg) shifts when
  // panned, exposing the outer canvasRoot — both count as "empty canvas".
  const isCanvasBg = (e) => e.target.dataset.canvasBg || e.target.dataset.canvasRoot

  const onBackgroundMouseDown = (e) => {
    handleMouseDown(e) // pans when space held / Pan tool / middle mouse
    if (panMode || e.button !== 0 || !isCanvasBg(e)) return

    // Finish any in-progress note/label edit, then suppress the browser's
    // native text selection so dragging doesn't highlight the whole board.
    const active = document.activeElement
    if (active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA')) active.blur()
    e.preventDefault()

    // Rubber-band selection. Drag a box on empty canvas to select what it covers.
    clearSelection()
    const x0 = e.clientX
    const y0 = e.clientY
    setMarquee({ x0, y0, x1: x0, y1: y0 })

    const hitsAt = (ev) => {
      const a = drop.toCanvas(Math.min(x0, ev.clientX), Math.min(y0, ev.clientY))
      const b = drop.toCanvas(Math.max(x0, ev.clientX), Math.max(y0, ev.clientY))
      return useCanvasStore
        .getState()
        .items.filter(
          (it) => it.x < b.x && it.x + it.width > a.x && it.y < b.y && it.y + it.height > a.y
        )
        .map((it) => it.id)
    }
    const moved = (ev) => Math.abs(ev.clientX - x0) > 3 || Math.abs(ev.clientY - y0) > 3
    const move = (ev) => {
      setMarquee({ x0, y0, x1: ev.clientX, y1: ev.clientY })
      if (moved(ev)) setSelection(hitsAt(ev)) // live — reflect the covered items
    }
    const up = (ev) => {
      window.removeEventListener('mousemove', move)
      window.removeEventListener('mouseup', up)
      setMarquee(null)
      if (moved(ev)) setSelection(hitsAt(ev))
    }
    window.addEventListener('mousemove', move)
    window.addEventListener('mouseup', up)
  }

  const onDoubleClick = (e) => {
    if (!isCanvasBg(e)) return
    addLabel(drop.toCanvas(e.clientX, e.clientY))
  }

  // Right-click menus. On an item: per-item actions. On empty canvas: add/arrange.
  const DEFAULT_SIZE = {
    image: { width: 180, height: 226 },
    video: { width: 220, height: 140 },
    note: { width: 150, height: 118 },
    swatch: { width: 56, height: Math.round(56 * SWATCH_RATIO) },
  }
  // Reset size: put a picture back at its natural proportions (and drop any
  // crop), rather than the fixed rectangle the old menu entry forced — which on
  // a portrait image just cropped it differently.
  const resetSize = (itemsToReset) => {
    // Labels size themselves to their text, so there's nothing to reset.
    itemsToReset = (itemsToReset || []).filter((it) => it.type !== 'label')
    if (!itemsToReset.length) return
    useCanvasStore.getState().pushHistory()
    Promise.all(itemsToReset.map(async (it) => {
      const fallback = DEFAULT_SIZE[it.type] || DEFAULT_SIZE.image
      const size = (it.type === 'image' || it.type === 'video') && it.src
        ? await loadImageSize(it.src).catch(() => null).then((d) => d ? fitImageBox(d.w, d.h) : fallback)
        : fallback
      return { id: it.id, crop: null, ...size }
    })).then((patches) => useCanvasStore.getState().updateItems(patches))
  }
  const duplicate = (item) => {
    const { id, zIndex, groupId, groupColor, paletteOf, ...rest } = item // eslint-disable-line no-unused-vars
    addItem({ ...rest, x: snapToGrid(item.x + 24), y: snapToGrid(item.y + 24) })
  }
  // Copy the given items to Palma's cross-board clipboard and mirror them to the
  // OS clipboard (image bytes for a lone image, else text) for pasting elsewhere.
  const copyItems = (its) => {
    if (!its?.length) return
    setItemClipboard(its)
    copyItemsToClipboard(its)
  }
  // Paste the clipboard. With `at` (right-clicked empty canvas) the set is
  // dropped with its top-left at the cursor; otherwise it's nudged off the
  // originals — both forms snapped to the grid and re-grouped independently.
  const pasteItems = (at) => {
    const clip = remapGroupIds(getItemClipboard())
    if (!clip.length) return
    if (at) {
      let minX = Infinity
      let minY = Infinity
      for (const it of clip) {
        minX = Math.min(minX, it.x)
        minY = Math.min(minY, it.y)
      }
      addItems(clip.map((it) => ({ ...it, x: snapToGrid(at.x + (it.x - minX)), y: snapToGrid(at.y + (it.y - minY)) })))
    } else {
      addItems(clip.map((it) => ({ ...it, x: snapToGrid(it.x + 24), y: snapToGrid(it.y + 24) })))
    }
  }
  // Persist a pasted image blob into the project and land it at a canvas point.
  const landPastedImageBlob = async (blob, at) => {
    const folder = useSessionStore.getState().session?.folder || ''
    const projectId = useSessionStore.getState().session?.id
    const ext = (blob.type.split('/')[1] || 'png').replace('jpeg', 'jpg')
    const file = new File([blob], `pasted_${uid('img')}.${ext}`, { type: blob.type })
    const { src, path } = await persistImage(folder, `assets/${file.name}`, file)
    const { liveId } = landBoardItem(projectId, {
      type: 'image', src, path, label: 'pasted',
      x: snapToGrid(at.x), y: snapToGrid(at.y),
      width: 200, height: 150, missing: false,
    })
    if (liveId) loadImageSize(src).then((d) => d && updateItem(liveId, fitImageBox(d.w, d.h)))
  }

  // Menu-driven paste (right-click → Paste). Unlike the window `paste` event,
  // a menu click has no clipboard event, so we reach the OS clipboard via the
  // async Clipboard API (Electron grants clipboard-read). Palma's own copied
  // items win when present (the common case); otherwise an OS image lands as an
  // image and OS text as a note.
  const pasteFromMenu = async (at) => {
    if (getItemClipboard().length) return pasteItems(at)
    const dest = at || centreOfViewport()
    try {
      if (navigator.clipboard?.read) {
        const cbItems = await navigator.clipboard.read()
        for (const it of cbItems) {
          const imgType = it.types.find((t) => t.startsWith('image/'))
          if (imgType) {
            await landPastedImageBlob(await it.getType(imgType), dest)
            return
          }
        }
      }
      const text = (await navigator.clipboard?.readText?.())?.trim()
      if (text) addItem({ type: 'note', content: text, x: snapToGrid(dest.x), y: snapToGrid(dest.y), width: 200, height: 140 })
    } catch {
      // Clipboard read blocked/empty — nothing to paste.
    }
  }

  // Copy the current selection to Palma's (and the OS) clipboard.
  const copySelection = () => {
    const sel = useCanvasStore.getState().selectedIds
    if (!sel.length) return
    copyItems(useCanvasStore.getState().items.filter((it) => sel.includes(it.id)))
  }

  // Relink a missing (or any) item to a file picked from disk — desktop only.
  const relink = async (item) => {
    const p = await pickFile({
      title: 'Relink file',
      filters: [
        { name: 'Media', extensions: ['jpg', 'jpeg', 'png', 'gif', 'webp', 'avif', 'svg', 'bmp', 'mp4', 'mov', 'webm', 'm4v', 'mkv', 'ts', 'm2ts', 'mts'] },
      ],
    })
    if (!p) return
    const src = await toAssetUrl(p)
    if (!src) return
    updateItem(item.id, { src, path: p, label: basename(p), missing: false })
  }
  // Export the board (images, notes, labels, swatches) as a high-res PNG or
  // PDF via a native Save dialog.
  const exportBoard = async (format = 'png', scale = 2) => {
    const its = useCanvasStore.getState().items
    const eds = useCanvasStore.getState().edges
    // Drawn in the board's current look (light / dark).
    const opts = { theme: document.documentElement.classList.contains('dark') ? 'dark' : 'light' }
    if (format === 'pdf') {
      const uri = await boardToPdfDataUri(its, eds, scale, opts)
      if (uri) await saveDataUrl('palma-board.pdf', uri, [{ name: 'PDF', extensions: ['pdf'] }])
    } else {
      const dataUrl = await exportBoardImage(its, eds, scale, opts)
      if (dataUrl) await saveDataUrl('palma-board.png', dataUrl, [{ name: 'PNG Image', extensions: ['png'] }])
    }
  }

  // Export menu shared by the toolbar button and the empty-canvas right-click
  // menu — PNG/PDF at 1× (smaller) or 2× (crisper).
  const exportEntries = () => [
    { label: 'Export PNG · 1×', icon: Export, onClick: () => exportBoard('png', 1) },
    { label: 'Export PNG · 2×', icon: Export, onClick: () => exportBoard('png', 2) },
    { label: 'Export PDF · 1×', icon: Export, onClick: () => exportBoard('pdf', 1) },
    { label: 'Export PDF · 2×', icon: Export, onClick: () => exportBoard('pdf', 2) },
  ]

  // The set a Move/Copy acts on: the whole selection if the right-clicked item is
  // part of a multi-selection, else just that item.
  const menuTargetItems = () => {
    const cur = useCanvasStore.getState().items
    const sel = useCanvasStore.getState().selectedIds
    const ids = menu?.item && sel.includes(menu.item.id) && sel.length > 1 ? sel : [menu?.item?.id]
    return cur.filter((it) => ids.includes(it.id))
  }

  // Move/Copy selected items into another project. The asset file is copied into
  // the target project's assets/ so the destination is self-contained; Move then
  // unlinks the item from this board (the original file is left in place).
  const relocateItems = async (target, mode, toMove) => {
    if (!target || !toMove?.length) return
    for (const it of toMove) {
      const { id, zIndex, ...rest } = it
      let src = it.src
      let path = it.path
      if (isDiskPath(it.path) && target.folder) {
        const newPath = await copyAsset(it.path, target.folder, `assets/${basename(it.path)}`)
        if (newPath) {
          const u = await toAssetUrl(newPath)
          if (u) {
            src = u
            path = newPath
          }
        }
      } else if (typeof it.src === 'string' && it.src.startsWith('data:') && target.folder) {
        const ext = (/^data:image\/([^;]+)/.exec(it.src)?.[1] || 'jpg').replace('jpeg', 'jpg').split('+')[0]
        const saved = await saveAsset(target.folder, `assets/item_${uid('img')}.${ext}`, it.src)
        if (saved) {
          const u = await toAssetUrl(saved)
          if (u) {
            src = u
            path = saved
          }
        }
      }
      const partial = { ...rest, src, path, missing: false }
      if (sessionId === target.id) useCanvasStore.getState().addItem(partial)
      else appendBoardItem(target.id, partial)
    }
    if (mode === 'move') deleteItems(toMove.map((it) => it.id))
    flashToast(`${mode === 'move' ? 'Moved' : 'Copied'} ${toMove.length} to ${target.name}`)
  }

  // Scale the whole selection from its box (or a frame from its own edges):
  // every unlocked member scales together about the side opposite the handle,
  // aspect locked, as one undo step. A Grid / Masonry / Row frame re-flows on
  // release so its gutters come back to the frame's even gap.
  const startSelectionResize = (e, dir) => {
    if (e.button !== 0) return
    e.stopPropagation()
    e.preventDefault()
    const st = useCanvasStore.getState()
    const sel = st.items.filter((it) => st.selectedIds.includes(it.id))
    const batch = sel.filter((it) => !it.locked)
    if (!batch.length) return
    // Anchor on the box the handles are drawn on (locked members included), so
    // the side opposite the handle really stays put.
    const left = Math.min(...sel.map((it) => it.x))
    const top = Math.min(...sel.map((it) => it.y))
    const right = Math.max(...sel.map((it) => it.x + it.width))
    const bottom = Math.max(...sel.map((it) => it.y + it.height))
    const gw = right - left || 1
    const gh = bottom - top || 1
    const W = dir.includes('w')
    const E = dir.includes('e')
    const N = dir.includes('n')
    const S = dir.includes('s')
    const ax = W ? right : E ? left : (left + right) / 2
    const ay = N ? bottom : S ? top : (top + bottom) / 2
    const minK = batchMinScale(batch)
    const z = st.zoom
    const sx = e.clientX
    const sy = e.clientY
    const groupIds = new Set(batch.map((it) => it.groupId).filter(Boolean))
    const frameId = groupIds.size === 1 && batch.every((it) => it.groupId) ? [...groupIds][0] : null
    let pushed = false
    setBoxSizing(true)
    const move = (ev) => {
      if (!pushed) {
        pushed = true
        useCanvasStore.getState().pushHistory()
      }
      const rx = (ev.clientX - sx) / z
      const ry = (ev.clientY - sy) / z
      const dx = E ? rx : W ? -rx : 0
      const dy = S ? ry : N ? -ry : 0
      const delta = E || W ? (N || S ? (dx * gw + dy * gh) / (gw * gw + gh * gh) : dx / gw) : dy / gh
      const k = Math.max(minK, 1 + delta)
      useCanvasStore.getState().updateItems(scaleBatch(batch, k, ax, ay))
    }
    const up = () => {
      setBoxSizing(false)
      window.removeEventListener('mousemove', move)
      window.removeEventListener('mouseup', up)
      if (!pushed || !frameId) return
      const s2 = useCanvasStore.getState()
      const members = s2.items.filter((it) => it.groupId === frameId)
      if (!members.length) return
      const origin = { x: Math.min(...members.map((m) => m.x)), y: Math.min(...members.map((m) => m.y)) }
      if ((members[0].groupLayout || 'free') !== 'free') s2.arrangeGroup(frameId, origin)
      else s2.clearFrameOverlap(frameId)
    }
    window.addEventListener('mousemove', move)
    window.addEventListener('mouseup', up)
  }

  const otherProjects = projects.filter((p) => p.id !== sessionId && !p.deleted)

  // Stable so memoised CanvasItems don't re-render every drag frame.
  const openItemMenu = useCallback((e, item) => setMenu({ x: e.clientX, y: e.clientY, item }), [])
  const onCanvasContextMenu = (e) => {
    if (!isCanvasBg(e)) return
    e.preventDefault()
    setMenu({ x: e.clientX, y: e.clientY, bgPos: drop.toCanvas(e.clientX, e.clientY) })
  }
  const menuItems = !menu
    ? []
    : menu.item
      ? [
          { label: 'Bring to front', icon: ArrowLineUp, onClick: () => bringToFront(menu.item.id) },
          { label: 'Send to back', icon: ArrowLineDown, onClick: () => sendToBack(menu.item.id) },
          { label: 'Copy', icon: Copy, hint: 'Ctrl C', onClick: () => copyItems(menuTargetItems()) },
          { label: 'Paste', icon: Clipboard, hint: 'Ctrl V', onClick: () => pasteFromMenu() },
          { label: 'Duplicate', icon: Copy, hint: 'Ctrl D', onClick: () => duplicate(menu.item) },
          ...(menu.item.type !== 'label'
            ? [{ label: 'Reset size', icon: ArrowCounterClockwise, onClick: () => resetSize(menuTargetItems()) }]
            : menu.item.fontSize
              ? [{
                  label: 'Reset text size',
                  icon: ArrowCounterClockwise,
                  onClick: () => {
                    pushHistory()
                    updateItem(menu.item.id, { fontSize: undefined })
                  },
                }]
              : []),
          ...(hasCrop(menu.item)
            ? [{ label: 'Reset crop', icon: Crop, onClick: () => updateItem(menu.item.id, { crop: null }) }]
            : []),
          ...(isGifItem(menu.item)
            ? [
                {
                  label: menu.item.gifPaused ? 'Play GIF' : 'Pause GIF',
                  icon: menu.item.gifPaused ? Play : Pause,
                  onClick: () => updateItem(menu.item.id, { gifPaused: !menu.item.gifPaused }),
                },
              ]
            : []),
          ...(selectedIds.length > 1 && selectedIds.includes(menu.item.id)
            ? [{ label: 'Group selection', icon: SelectionPlus, hint: 'Ctrl G', onClick: () => group(useCanvasStore.getState().selectedIds) }]
            : []),
          ...(menu.item.groupId
            ? [
                { label: 'Rename group', icon: TextT, onClick: () => setEditingGroup(menu.item.groupId) },
                { label: 'Remove from frame', icon: Minus, onClick: () => removeFromGroup(menu.item.id) },
                { label: 'Unframe', icon: SelectionSlash, hint: 'Ctrl ⇧ G', onClick: () => ungroup([menu.item.id]) },
              ]
            : []),
          {
            label: menu.item.locked ? 'Unlock' : 'Lock',
            icon: menu.item.locked ? LockOpen : Lock,
            hint: 'Ctrl L',
            onClick: () =>
              toggleLock(
                selectedIds.includes(menu.item.id) && selectedIds.length > 1 ? selectedIds : [menu.item.id]
              ),
          },
          ...(isElectron() && isDiskPath(menu.item.path)
            ? [{ label: 'Reveal in Explorer', icon: FolderOpen, onClick: () => revealInFolder(menu.item.path) }]
            : []),
          ...(menu.item.sourceUrl
            ? [{ label: 'Open original link', icon: LinkSimple, onClick: () => openExternalUrl(menu.item.sourceUrl) }]
            : []),
          ...(isElectron() && (menu.item.type === 'image' || menu.item.type === 'video')
            ? [{ label: 'Relink file…', icon: LinkSimple, onClick: () => relink(menu.item) }]
            : []),
          ...(edges.some((e) => e.from === menu.item.id || e.to === menu.item.id)
            ? [{ label: 'Break links', icon: LinkBreak, onClick: () => breakLinks(menuTargetItems().map((it) => it.id)) }]
            : []),
          ...(isElectron() && otherProjects.length
            ? [
                { separator: true },
                { label: 'Move to project…', icon: ArrowRight, onClick: () => setPicker({ mode: 'move', items: menuTargetItems() }) },
                { label: 'Copy to project…', icon: ArrowsLeftRight, onClick: () => setPicker({ mode: 'copy', items: menuTargetItems() }) },
              ]
            : []),
          { separator: true },
          { label: 'Send to Storyboard', icon: FilmSlate, hint: 'Ctrl B', onClick: () => sendToStoryboard(menuTargetItems()) },
          { separator: true },
          { label: 'Delete', icon: Trash, danger: true, hint: 'Del', onClick: () => deleteItem(menu.item.id) },
        ]
      : [
          { label: 'Add label', icon: TextT, hint: 'Double-click', onClick: () => addLabel(menu.bgPos) },
          { label: 'Add note', onClick: () => addNote(menu.bgPos) },
          { label: 'Pick a colour', icon: Eyedropper, hint: 'I', onClick: () => pickColour() },
          { separator: true },
          ...(selectedIds.length
            ? [{ label: 'Copy', icon: Copy, hint: 'Ctrl C', onClick: copySelection }]
            : []),
          { label: 'Paste', icon: Clipboard, hint: 'Ctrl V', onClick: () => pasteFromMenu(menu.bgPos) },
          { separator: true },
          { label: 'Tidy', onClick: handleTidy },
          ...(items.length
            ? [
                { label: 'Zoom to fit', icon: ArrowsIn, hint: 'Ctrl 1', onClick: zoomToFit },
                { separator: true },
                ...exportEntries(),
              ]
            : []),
        ]

  return (
    <div className="flex-1 min-h-0 flex flex-col">
      <CanvasToolbar count={items.length} onExport={() => onOpenExport?.()} />

      <div
        ref={canvasRef}
        data-canvas-root="1"
        onMouseDown={onBackgroundMouseDown}
        onDoubleClick={onDoubleClick}
        onContextMenu={onCanvasContextMenu}
        onDragEnter={drop.handleDragEnter}
        onDragOver={drop.handleDragOver}
        onDragLeave={drop.handleDragLeave}
        onDrop={drop.handleDrop}
        className="relative flex-1 overflow-hidden"
        style={{
          backgroundColor: 'var(--bg)',
          cursor: panMode ? (isPanning ? 'grabbing' : 'grab') : 'default',
        }}
      >
        {/* Connectors — screen-space SVG (crisp at any zoom), painted behind the
            items layer. Lines run edge-to-edge; click to select, double-click to
            label. The dashed line is the in-progress drag from a link handle. */}
        <Connectors
          edges={edges}
          itemById={itemById}
          panX={panX}
          panY={panY}
          zoom={zoom}
          selectedEdgeId={selectedEdgeId}
          linking={linking}
          editingEdge={editingEdge}
          setEditingEdge={setEditingEdge}
        />

        <div
          data-canvas-bg="1"
          className="absolute top-0 left-0 w-full h-full"
          style={{
            transform: `translate(${panX}px, ${panY}px) scale(${zoom})`,
            transformOrigin: '0 0',
            // Composited layer: pan/zoom becomes a GPU transform instead of a
            // relayout+repaint of every card each frame. But we only hint
            // `will-change` WHILE actively panning/zooming — at rest it's dropped
            // so Chromium re-rasterises the layer at the current zoom instead of
            // GPU-upscaling a stale base-resolution texture (the "blurry when
            // zoomed in" bug). `interacting` flips off ~160ms after motion stops.
            willChange: interacting ? 'transform' : 'auto',
            zIndex: 1,
            // Inverse zoom for item chrome (note colour pill,
            // video controls) to counter-scale against, so it stays crisp instead
            // of rasterising up and blurring when zoomed in. Clamped to ≤1: when
            // zoomed OUT (zoom<1) we must NOT enlarge the chrome — that made the
            // pill balloon past a small card — so it just scales down with it.
            '--inv-zoom': Math.min(1, 1 / zoom),
            // Interactive controls must stay reachable even when a large card is
            // viewed at a low zoom. Decorative chrome can still shrink with it.
            '--control-inv-zoom': 1 / zoom,
          }}
        >
          {/* Group frames — a coloured outline + wash around each group's
              bounding box, strong enough to read as a region at rest; fully
              saturated when selected or targeted by a drop. The border is
              counter-scaled so it holds its screen thickness at any zoom. Sits
              behind items (zIndex 0) and never intercepts pointer events. */}
          {groupBoxes.map((g) => {
            const active = selectedGroupIds.has(g.id)
            const targeted = dropTargetGroupId === g.id
            const color = g.color || '#8a8a8a'
            return (
              <div
                key={g.id}
                className={`frame-box absolute pointer-events-none ${animating || storeGliding ? 'gliding' : ''}`}
                style={{
                  left: g.minX - FRAME_PAD,
                  top: g.minY - FRAME_PAD,
                  width: g.maxX - g.minX + FRAME_PAD * 2,
                  height: g.maxY - g.minY + FRAME_PAD * 2,
                  borderRadius: 16,
                  border: `calc(${active || targeted ? 2 : 1.5}px * var(--control-inv-zoom, 1)) solid color-mix(in srgb, ${color} ${active || targeted ? 100 : 75}%, transparent)`,
                  background: `color-mix(in srgb, ${color} ${targeted ? 16 : active ? 12 : 9}%, transparent)`,
                  zIndex: 0,
                }}
              />
            )
          })}

          {items.map((item) => (
            <CanvasItem
              key={item.id}
              item={item}
              zoom={zoom}
              selected={selectedIds.includes(item.id)}
              panMode={panMode}
              animating={animating || storeGliding}
              onContextMenu={openItemMenu}
              onOpenMedia={setViewer}
            />
          ))}
        </div>

        {viewer && <MediaLightbox asset={viewer} onClose={() => setViewer(null)} />}

        {/* Group title chips — screen-space so text stays crisp at any zoom. A
            named group shows its label at the frame's top-left. While a group is
            the active selection the chip is hidden (the floating toolbar owns that
            space and offers Rename), so the two never overlap. Inline edit shows
            whenever this group is being renamed. */}
        <div className="absolute inset-0 z-20 overflow-hidden pointer-events-none">
          {groupBoxes.map((g) => {
            const editing = editingGroup === g.id
            const color = g.color || '#8a8a8a'
            const left = panX + (g.minX - FRAME_PAD) * zoom
            const top = panY + (g.minY - FRAME_PAD) * zoom
            return (
              <div
                key={g.id}
                className="absolute pointer-events-auto"
                style={{ left, top: top - 6, transform: 'translateY(-100%)' }}
                onMouseDown={(e) => e.stopPropagation()}
              >
                {editing ? (
                  <input
                    autoFocus
                    defaultValue={g.name}
                    placeholder="Frame name"
                    onBlur={(e) => {
                      renameGroup(g.id, e.target.value)
                      setEditingGroup(null)
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault()
                        e.currentTarget.blur()
                      } else if (e.key === 'Escape') {
                        setEditingGroup(null)
                      }
                    }}
                    className="h-6 w-[170px] rounded-md bg-surface border-[0.5px] border-[var(--border-2)] px-2 text-[12px] text-ink outline-none"
                  />
                ) : (
                  <FrameTitle
                    name={g.name}
                    color={color}
                    count={g.count}
                    onPointerDown={(e) => startFrameDrag(e, g.id)}
                    onRename={() => setEditingGroup(g.id)}
                    onColor={() => toggleColorPop(g.id, 'title')}
                  />
                )}
                {colorPop?.id === g.id && colorPop.at === 'title' && (
                  <FrameColorPopover
                    color={g.color}
                    onPick={(c, opts) => setGroupColor(g.id, c, opts)}
                    onClose={() => setColorPop(null)}
                  />
                )}
              </div>
            )
          })}
        </div>

        {/* Selection box handles — for a multi-selection, or a frame picked by
            its title chip, the handles sit on the box's edges (a frame's own
            outline) rather than on every picture inside it. Screen space, so
            they keep their size at any zoom. */}
        {selection &&
          selection.count > 1 &&
          !selection.allLocked &&
          !marquee &&
          !panMode &&
          !draggingItems &&
          (() => {
            // Frame-shaped only when it IS the whole frame; a few members
            // shift-picked inside one get a plain selection box.
            const whole = selection.grouped && items.filter((it) => it.groupId === selection.groupId).length === selection.count
            const pad = whole ? FRAME_PAD : 0
            const l = panX + (selection.minX - pad) * zoom
            const t = panY + (selection.minY - pad) * zoom
            const w = (selection.maxX - selection.minX + pad * 2) * zoom
            const h = (selection.maxY - selection.minY + pad * 2) * zoom
            return (
              // Under the frame title chips (z-20) so the top-left handle
              // never steals a press meant for dragging the frame by its chip.
              <div className="absolute inset-0 z-[15] pointer-events-none overflow-hidden">
                <div
                  className="absolute"
                  style={{
                    left: l,
                    top: t,
                    width: w,
                    height: h,
                    borderRadius: whole ? 16 : 3,
                    boxShadow: whole ? 'none' : '0 0 0 1px color-mix(in srgb, var(--accent) 55%, transparent)',
                  }}
                >
                  {BOX_HANDLES.map(({ dir, left, top, cursor, side }) => (
                    <div
                      key={dir}
                      onMouseDown={(e) => startSelectionResize(e, dir)}
                      title="Drag to scale the selection together"
                      className="absolute pointer-events-auto grid place-items-center"
                      style={{
                        left,
                        top,
                        width: side === 'v' ? 16 : side === 'h' ? 28 : 20,
                        height: side === 'v' ? 28 : side === 'h' ? 16 : 20,
                        transform: 'translate(-50%, -50%)',
                        cursor,
                      }}
                    >
                      <span
                        className={side === 'v' ? 'w-[5px] h-3.5 rounded-full' : side === 'h' ? 'w-3.5 h-[5px] rounded-full' : 'w-2.5 h-2.5 rounded-[2px]'}
                        style={{ background: 'var(--bg)', border: '1.5px solid var(--accent)', boxShadow: '0 1px 2px rgba(0,0,0,0.18)' }}
                      />
                    </div>
                  ))}
                </div>
              </div>
            )
          })()}

        {/* Palette strip under a selected picture / frame. */}
        {paletteTarget && !marquee && !panMode && !draggingItems && !boxSizing && (() => {
          // Clear the chrome the strip would otherwise land on. Below: a frame
          // near the top has its selection toolbar under it (same rule as the
          // toolbar below), so the strip drops under that. Flipped above (box
          // near the dock): a frame has its title chip and usually its toolbar
          // up there; a lone picture has its link dot.
          const frame = paletteTarget.frame
          const toolbarBelow = frame && panY + selection.minY * zoom - (FRAME_PAD * zoom + 34) < 56
          return (
          <ImagePalette
            srcs={paletteTarget.srcs}
            box={paletteTarget.box}
            panX={panX}
            panY={panY}
            zoom={zoom}
            viewH={canvasRef.current?.clientHeight || 800}
            offset={toolbarBelow ? 46 : 0}
            flipOffset={frame ? (toolbarBelow ? 30 : 80) : 22}
            saved={savedForTarget}
            onSave={(hex) => saveSwatches(paletteTarget, [hex])}
            onSaveAll={(cols) => saveSwatches(paletteTarget, cols, true)}
          />
          )
        })()}

        {/* Floating selection toolbar — Miro-style. Sits above (or below, near the
            top edge) the multi-selection, in screen space. */}
        {selection &&
          !marquee &&
          !panMode &&
          !draggingItems &&
          !editingGroup &&
          !boxSizing &&
          (() => {
            const cx = panX + ((selection.minX + selection.maxX) / 2) * zoom
            // A selected frame's title chip sits above it, so lift clear of it.
            const topY = panY + selection.minY * zoom - (selection.grouped ? FRAME_PAD * zoom + 34 : 0)
            const below = topY < 56
            const y = below ? panY + (selection.maxY + (selection.grouped ? FRAME_PAD : 0)) * zoom + 10 : topY - 10
            return (
              <div
                className="absolute z-30"
                style={{ left: cx, top: y, transform: `translate(-50%, ${below ? '0' : '-100%'})` }}
                onMouseDown={(e) => e.stopPropagation()}
              >
                <div className="pop-in glass-bar flex items-center gap-0.5 rounded-lg px-1 py-1">
                  <SelBtn icon={AlignLeft} label="Align left" onClick={() => alignSelected('left')} />
                  <SelBtn icon={AlignCenterVertical} label="Align horizontal centres" onClick={() => alignSelected('hcenter')} />
                  <SelBtn icon={AlignRight} label="Align right" onClick={() => alignSelected('right')} />
                  <SelSep />
                  <SelBtn icon={AlignTop} label="Align top" onClick={() => alignSelected('top')} />
                  <SelBtn icon={AlignCenterHorizontal} label="Align vertical centres" onClick={() => alignSelected('vmiddle')} />
                  <SelBtn icon={AlignBottom} label="Align bottom" onClick={() => alignSelected('bottom')} />
                  {selection.count >= 3 && !(selection.grouped && selection.layout !== 'free') && (
                    <>
                      <SelSep />
                      <SelBtn icon={Columns} label="Distribute horizontally" onClick={() => distributeSelected('h')} />
                      <SelBtn icon={Rows} label="Distribute vertically" onClick={() => distributeSelected('v')} />
                    </>
                  )}
                  <SelSep />
                  {selection.grouped ? (
                    <>
                      {LAYOUT_BTNS.map(({ mode, icon, label }) => (
                        <SelBtn key={mode} icon={icon} label={label} active={selection.layout === mode} onClick={() => glide(() => setGroupLayout(selection.groupId, mode))} />
                      ))}
                      <SelSep />
                      <SelBtn icon={CopySimple} label="Duplicate as new direction" onClick={() => duplicateFrame(selection.groupId)} />
                      <SelSep />
                      <SelBtn icon={TextT} label="Rename frame" onClick={() => setEditingGroup(selection.groupId)} />
                      <SelBtn colorToggle icon={Palette} label="Frame colour" active={colorPop?.id === selection.groupId} onClick={() => toggleColorPop(selection.groupId, 'toolbar')} />
                      <SelBtn icon={SelectionSlash} label="Unframe" onClick={() => ungroup(selectedIds)} />
                    </>
                  ) : (
                    <SelBtn icon={SelectionPlus} label="Frame selection (Ctrl G)" onClick={() => group(selectedIds)} />
                  )}
                  <SelBtn
                    icon={selection.allLocked ? LockOpen : Lock}
                    label={selection.allLocked ? 'Unlock' : 'Lock'}
                    onClick={() => toggleLock(selectedIds)}
                  />
                  <SelSep />
                  <SelBtn icon={Trash} label="Delete" danger onClick={() => deleteItems(selectedIds)} />
                </div>
                {selection.grouped && colorPop?.id === selection.groupId && colorPop.at === 'toolbar' && (
                  <FrameColorPopover
                    className="right-0 top-full mt-1.5"
                    color={groupBoxes.find((b) => b.id === selection.groupId)?.color}
                    onPick={(c, opts) => setGroupColor(selection.groupId, c, opts)}
                    onClose={() => setColorPop(null)}
                  />
                )}
              </div>
            )
          })()}

        {items.length === 0 && (
          <div className="absolute inset-0 grid place-items-center pointer-events-none">
            <div className="text-center">
              <div className="text-[13px] text-ink-3 font-light">{emptyHint}</div>
              <div className="text-[11px] text-ink-3 opacity-60 mt-1.5">
                Double-click for a label · right-click for a note · space + drag to pan
              </div>
            </div>
          </div>
        )}

        {isDraggingFiles && (
          <div
            className="fade-in absolute inset-3 rounded-[10px] pointer-events-none grid place-items-center"
            style={{ border: '1.5px dashed var(--border-2)', background: 'rgba(10,10,10,0.03)' }}
          >
            <span className="text-[13px] text-ink-2">Drop to add</span>
          </div>
        )}

        {/* Rubber-band selection box. Positioned absolute inside the relative
            canvas container (NOT fixed — framer-motion transforms upstream would
            otherwise reparent a fixed box and misplace it). */}
        {marquee &&
          (() => {
            const rect = canvasRef.current?.getBoundingClientRect()
            if (!rect) return null
            return (
              <div
                className="absolute z-40 pointer-events-none rounded-[2px]"
                style={{
                  left: Math.min(marquee.x0, marquee.x1) - rect.left,
                  top: Math.min(marquee.y0, marquee.y1) - rect.top,
                  width: Math.abs(marquee.x1 - marquee.x0),
                  height: Math.abs(marquee.y1 - marquee.y0),
                  border: '1px solid var(--accent)',
                  background: 'rgba(10,10,10,0.06)',
                }}
              />
            )
          })()}

        {/* Selection count — quiet chip, bottom-left, only for a multi-selection. */}
        {selectedIds.length > 1 && (
          <div className="pop-in glass-bar absolute bottom-5 left-5 z-30 rounded-full px-3 py-1.5 text-[12px] text-ink-2 tabular-nums pointer-events-none">
            {selectedIds.length} selected
          </div>
        )}

        {/* Shortcuts cheat-sheet — press ? to toggle. */}
        <AnimatePresence>
          {showHelp && <ShortcutsHelp onClose={() => setShowHelp(false)} />}
        </AnimatePresence>

        {/* Move / Copy to project picker. */}
        <AnimatePresence>
          {picker && (
            <ProjectPicker
              mode={picker.mode}
              count={picker.items.length}
              projects={otherProjects}
              onPick={(target) => {
                const sel = picker
                setPicker(null)
                relocateItems(target, sel.mode, sel.items)
              }}
              onClose={() => setPicker(null)}
            />
          )}
        </AnimatePresence>

        {/* Transient confirmation toast (move/copy). */}
        <AnimatePresence>
          {toast && (
            <motion.div
              className="glass-bar absolute top-4 left-1/2 z-[60] rounded-full px-4 py-2 text-[12px] text-ink pointer-events-none"
              initial={{ opacity: 0, y: -8, x: '-50%', scale: 0.96 }}
              animate={{ opacity: 1, y: 0, x: '-50%', scale: 1 }}
              exit={{ opacity: 0, y: -8, x: '-50%', scale: 0.96 }}
              transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
            >
              {toast}
            </motion.div>
          )}
        </AnimatePresence>

        {/* Board tools — a dock floating on the canvas's bottom edge. */}
        <ToolDock
          onAddLabel={() => addLabel()}
          onAddNote={() => addNote()}
          onPickColour={pickColour}
          onAddFiles={addFiles}
          onTidy={handleTidy}
          extra={tools}
        />

        {/* Zoom control — vertical stack, pinned bottom-right, always visible.
            The reliable way to zoom the board (trackpad pinch isn't forwarded by
            every host WebView). The percentage is a menu of the levels worth
            jumping to, including Fit and Zoom to selection. */}
        <ZoomControl
          zoom={zoom}
          onIn={zoomIn}
          onOut={zoomOut}
          onZoomTo={zoomTo}
          onFit={zoomToFit}
          onFitSelection={zoomToSelection}
          hasSelection={selectedIds.length > 0}
          hasItems={items.length > 0}
        />
      </div>

      <AnimatePresence>
        {menu && (
          <ContextMenu key={`menu-${menu.x}-${menu.y}`} x={menu.x} y={menu.y} items={menuItems} onClose={() => setMenu(null)} />
        )}
      </AnimatePresence>
    </div>
  )
}

// Shortcuts cheat-sheet — a quiet centred card. Toggled with `?`, closes on
// Esc or a click on the backdrop.
const SHORTCUTS = [
  ['Select / add to selection', 'Click · Shift-click'],
  ['Marquee select', 'Drag on empty canvas'],
  ['Select all', 'Ctrl A'],
  ['Copy · Paste · Duplicate', 'Ctrl C · V · D'],
  ['Paste image / text / URL from clipboard', 'Ctrl V'],
  ['Frame · Unframe', 'Ctrl G · Ctrl Shift G'],
  ['Lock · Unlock', 'Ctrl L'],
  ['Send to Storyboard', 'Ctrl B'],
  ['Select · Pan', 'V · H'],
  ['Connect items', 'Drag the dot above an item'],
  ['Break a link', 'Alt-click it · drag an end off'],
  ['Rearrange a frame · take an item out', 'Drag inside it · drag it out'],
  ['Delete selection', 'Del · Backspace'],
  ['Nudge (fine with Shift)', 'Arrow keys'],
  ['Undo · Redo', 'Ctrl Z · Ctrl Shift Z'],
  ['Pan', 'Space-drag · middle-drag'],
  ['Zoom', 'Ctrl-scroll · pinch · +/−'],
  ['100% · Fit board · Fit selection', 'Ctrl 0 · 1 · 2'],
  ['Scale media (aspect locked)', 'Drag the corner handle'],
  ['Scale a frame or selection', 'Drag its edge handles'],
  ['Resize a label\'s text', 'Select it · drag a handle'],
  ['Crop media', 'Ctrl-drag the handle'],
  ['Reposition inside a crop', 'Ctrl-drag the picture'],
  ['Stretch freely', 'Shift-drag the handle'],
  ['Add label', 'Double-click'],
  ['Add note', 'Right-click → Add note'],
  ['Scale a note and its text', 'Drag a corner (side: reflow)'],
  ['Pick a colour from anywhere', 'I'],
  ['Save a picture\'s colours', 'Select it · click a colour'],
  ['Copy a swatch\'s hex', 'Double-click it'],
  ['Deselect', 'Esc'],
  ['This cheat-sheet', '?'],
]
function ShortcutsHelp({ onClose }) {
  return (
    <motion.div
      className="absolute inset-0 z-50 grid place-items-center"
      style={{ background: 'rgba(10,10,10,0.5)' }}
      onMouseDown={onClose}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.15, ease: 'easeOut' }}
    >
      <motion.div
        className="glass-bar w-[380px] max-w-[90%] rounded-[12px] p-5"
        onMouseDown={(e) => e.stopPropagation()}
        initial={{ opacity: 0, y: 8, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, y: 6, scale: 0.98 }}
        transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
      >
        <div className="flex items-center justify-between mb-3">
          <span className="font-serif text-[16px] text-ink">Keyboard shortcuts</span>
          <button onClick={onClose} aria-label="Close" className="text-ink-3 hover:text-ink transition-colors">
            <Plus size={16} className="rotate-45" />
          </button>
        </div>
        <div className="flex flex-col gap-1.5">
          {SHORTCUTS.map(([label, keys]) => (
            <div key={label} className="flex items-center justify-between gap-4">
              <span className="text-[12px] text-ink-2">{label}</span>
              <span className="text-[11px] font-mono text-ink-3 text-right">{keys}</span>
            </div>
          ))}
        </div>
      </motion.div>
    </motion.div>
  )
}

// Move/Copy-to-project picker — a centred list of the other projects.
function ProjectPicker({ mode, count, projects, onPick, onClose }) {
  return (
    <motion.div
      className="absolute inset-0 z-[60] grid place-items-center"
      style={{ background: 'rgba(10,10,10,0.5)' }}
      onMouseDown={onClose}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.15, ease: 'easeOut' }}
    >
      <motion.div
        className="glass-bar w-[300px] max-w-[90%] rounded-[12px] p-4"
        onMouseDown={(e) => e.stopPropagation()}
        initial={{ opacity: 0, y: 8, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, y: 6, scale: 0.98 }}
        transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
      >
        <div className="font-serif text-[15px] text-ink mb-1">
          {mode === 'move' ? 'Move' : 'Copy'} {count} {count === 1 ? 'item' : 'items'}
        </div>
        <div className="text-[11px] text-ink-3 mb-3">Choose a destination project</div>
        <div className="flex flex-col gap-0.5 max-h-[300px] overflow-y-auto -mx-1">
          {projects.length === 0 ? (
            <div className="text-[12px] text-ink-3 px-1 py-2">No other projects yet.</div>
          ) : (
            projects.map((p) => (
              <button
                key={p.id}
                onClick={() => onPick(p)}
                className="flex items-center gap-2.5 px-2 py-2 rounded-md text-left hover:bg-[var(--sand-hover)] transition-colors"
              >
                <span
                  className="w-3.5 h-3.5 rounded-[3px] shrink-0"
                  style={{ background: p.palette?.[0] || 'var(--surface-3)', border: '0.5px solid var(--border-2)' }}
                />
                <span className="text-[13px] text-ink truncate">{p.name}</span>
              </button>
            ))
          )}
        </div>
      </motion.div>
    </motion.div>
  )
}

// Floating selection-toolbar button + separator.
const FRAME_PAD = 20
// Handles on a selection box / frame edge: four corners plus a bar mid-side.
const BOX_HANDLES = [
  { dir: 'nw', left: '0%', top: '0%', cursor: 'nwse-resize' },
  { dir: 'ne', left: '100%', top: '0%', cursor: 'nesw-resize' },
  { dir: 'sw', left: '0%', top: '100%', cursor: 'nesw-resize' },
  { dir: 'se', left: '100%', top: '100%', cursor: 'nwse-resize' },
  { dir: 'n', left: '50%', top: '0%', cursor: 'ns-resize', side: 'h' },
  { dir: 's', left: '50%', top: '100%', cursor: 'ns-resize', side: 'h' },
  { dir: 'w', left: '0%', top: '50%', cursor: 'ew-resize', side: 'v' },
  { dir: 'e', left: '100%', top: '50%', cursor: 'ew-resize', side: 'v' },
]
const LAYOUT_BTNS = [
  { mode: 'free', icon: Hand, label: 'Free layout' },
  { mode: 'grid', icon: GridFour, label: 'Grid layout' },
  { mode: 'masonry', icon: Kanban, label: 'Masonry layout' },
  { mode: 'row', icon: ArrowsHorizontal, label: 'Row layout' },
]

// Swatch popover for a frame's colour. Preset swatches commit on click (one
// undo step each). The custom wheel scrubs live: the first `input` of a pick
// pushes one undo entry, later ones apply without history, and the native
// `change` (picker committed/closed) ends the pick — so a cancelled picker
// leaves the undo/redo stacks untouched and every pick is its own step.
function FrameColorPopover({ color, onPick, onClose, className = 'left-0 top-full mt-1.5' }) {
  const ref = useRef(null)
  const inputRef = useRef(null)
  const closeRef = useRef(onClose)
  closeRef.current = onClose
  const onPickRef = useRef(onPick)
  onPickRef.current = onPick
  useEffect(() => {
    const away = (e) => {
      // The toggles (title dot, toolbar button) handle their own click, so an
      // outside-close here would just reopen it on the same click.
      if (!ref.current?.contains(e.target) && !e.target.closest?.('[data-frame-color-toggle]')) closeRef.current()
    }
    // Capture + stop so the board's own Escape (clear selection) doesn't also fire.
    const esc = (e) => {
      if (e.key !== 'Escape') return
      e.stopPropagation()
      closeRef.current()
    }
    window.addEventListener('pointerdown', away, true)
    window.addEventListener('keydown', esc, true)
    return () => {
      window.removeEventListener('pointerdown', away, true)
      window.removeEventListener('keydown', esc, true)
    }
  }, [])
  useEffect(() => {
    const el = inputRef.current
    if (!el) return
    let picking = false
    const onInput = () => {
      onPickRef.current(el.value, { history: !picking })
      picking = true
    }
    // Picker done: end the pick and hand focus back, or the board's key
    // handler (which ignores focused inputs) would swallow Ctrl+Z / Delete.
    const onDone = () => {
      picking = false
      el.blur()
    }
    el.addEventListener('input', onInput)
    el.addEventListener('change', onDone)
    return () => {
      el.removeEventListener('input', onInput)
      el.removeEventListener('change', onDone)
    }
  }, [])
  const lc = (color || '').toLowerCase()
  const custom = !!color && !FRAME_SWATCHES.some((s) => s.toLowerCase() === lc)
  const ring = '0 0 0 2px var(--surface-3), 0 0 0 3.5px var(--ink)'
  const rest = 'inset 0 0 0 0.5px rgba(0,0,0,0.14)'
  const tick = <Check size={14} weight="regular" className="text-white" style={{ filter: 'drop-shadow(0 1px 1px rgba(0,0,0,0.35))' }} />
  return (
    <div
      ref={ref}
      className={`pop-in absolute z-40 w-[204px] rounded-xl p-3 bg-surface-3 border-[0.5px] border-[var(--border-2)] ${className}`}
      style={{ boxShadow: 'var(--shadow-lifted)' }}
      onPointerDown={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
    >
      <div className="flex items-baseline justify-between mb-3 px-0.5">
        <span className="text-[11px] font-medium text-ink">Frame colour</span>
        <span className="text-[10px] uppercase tracking-[0.04em] tabular-nums text-ink-3">{color || ''}</span>
      </div>
      <div className="grid grid-cols-5 gap-2.5">
        {FRAME_SWATCHES.map((s) => {
          const on = s.toLowerCase() === lc
          return (
            <button
              key={s}
              title={s}
              aria-label={`Frame colour ${s}`}
              aria-pressed={on}
              onClick={() => {
                onPick(s)
                onClose()
              }}
              className="grid place-items-center w-7 h-7 rounded-full transition-transform duration-150 hover:scale-110 active:scale-95"
              style={{ background: s, boxShadow: on ? ring : rest }}
            >
              {on && tick}
            </button>
          )
        })}
      </div>
      <div className="h-px my-3 bg-[var(--border)]" />
      <label className="relative flex items-center gap-2.5 h-9 -mx-1 px-1 rounded-lg cursor-pointer hover:bg-[var(--sand-hover)] transition-colors">
        <span
          className="grid place-items-center w-7 h-7 rounded-full shrink-0"
          style={{
            background: custom ? color : 'conic-gradient(#ef4444, #f59e0b, #22c55e, #3b82f6, #8b5cf6, #ec4899, #ef4444)',
            boxShadow: custom ? ring : rest,
          }}
        >
          {custom ? tick : <span className="w-3 h-3 rounded-full bg-surface-3" />}
        </span>
        <span className="text-[12px] text-ink-2">Custom colour…</span>
        {/* Uncontrolled: the native listeners above drive it; React's onChange
            would fire per input and can't tell a pick's start from its end. */}
        <input
          ref={inputRef}
          type="color"
          defaultValue={/^#[0-9a-f]{6}$/i.test(color || '') ? color : '#888888'}
          className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
        />
      </label>
    </div>
  )
}

// A frame's title: colour dot (click opens the colour popover), name, member count.
// Drag it to move the frame; click to select it; double-click to rename.
function FrameTitle({ name, color, count, onPointerDown, onRename, onColor }) {
  return (
    <div
      onPointerDown={onPointerDown}
      onDoubleClick={onRename}
      className="frame-title flex items-center gap-1.5 h-6 max-w-[240px] pl-1.5 pr-2 rounded-md text-[12px] leading-none cursor-grab active:cursor-grabbing select-none"
      style={{ '--frame-c': color }}
    >
      <button
        onPointerDown={(e) => e.stopPropagation()}
        onClick={onColor}
        data-frame-color-toggle
        title="Change frame colour"
        className="w-3 h-3 rounded-full shrink-0 transition-transform duration-150 hover:scale-125"
        style={{ background: color }}
      />
      <span className={`truncate font-medium ${name ? 'text-ink' : 'text-ink-3'}`}>{name || 'Untitled frame'}</span>
      <span className="text-ink-3 tabular-nums">{count}</span>
    </div>
  )
}

function SelBtn({ icon: Icon, label, onClick, danger, active, colorToggle }) {
  return (
    <button
      onClick={onClick}
      data-frame-color-toggle={colorToggle || undefined}
      title={label}
      aria-label={label}
      aria-pressed={active}
      className={`grid place-items-center w-7 h-7 rounded-md transition-colors hover:bg-[var(--sand-hover)] ${
        active ? 'bg-[var(--sand-hover)] text-ink' : danger ? 'text-ink-2 hover:text-warning' : 'text-ink-2 hover:text-ink'
      }`}
    >
      <Icon size={16} weight="regular" />
    </button>
  )
}
function SelSep() {
  return <span className="w-px h-5 mx-0.5 bg-[var(--border-2)] shrink-0" />
}

// Prominent, always-on canvas zoom control, pinned bottom-right. Sits outside
// the panned/zoomed layer so it stays put. Frosted (.glass-bar) — the brand's
// sanctioned floating-overlay treatment.
//
// The percentage is a button, not a readout: clicking it opens the levels worth
// jumping to (Fit, the selection, and round stops) with their shortcuts, which
// is where the zoom controls of every canvas tool eventually end up.
const ZOOM_PRESETS = [0.25, 0.5, 1, 2, 4]
function ZoomControl({ zoom, onIn, onOut, onZoomTo, onFit, onFitSelection, hasSelection, hasItems }) {
  const [open, setOpen] = useState(false)
  const rootRef = useRef(null)

  // Close the menu on any click outside it (capture, so it settles before the
  // click reaches the canvas and starts a marquee).
  useEffect(() => {
    if (!open) return
    const onDown = (e) => {
      if (!rootRef.current?.contains(e.target)) setOpen(false)
    }
    document.addEventListener('pointerdown', onDown, true)
    return () => document.removeEventListener('pointerdown', onDown, true)
  }, [open])

  // Every row is the same 40px-wide box, centred, so the +, %, −, rule and
  // fit-view glyph sit on one clean vertical axis.
  const ZBtn = ({ icon: Icon, label, onClick, disabled }) => (
    <button
      onClick={onClick}
      disabled={disabled}
      title={label}
      aria-label={label}
      className="grid place-items-center w-10 h-10 rounded-full text-ink-2 hover:text-ink hover:bg-[var(--sand-hover)] disabled:opacity-30 disabled:hover:bg-transparent transition-colors"
    >
      <Icon size={19} weight="regular" />
    </button>
  )
  const Row = ({ label, hint, onClick, disabled }) => (
    <button
      onClick={() => {
        setOpen(false)
        onClick()
      }}
      disabled={disabled}
      className="flex items-center justify-between gap-6 w-full px-2.5 py-1.5 rounded-md text-left text-[12px] text-ink hover:bg-[var(--sand-hover)] disabled:opacity-35 disabled:hover:bg-transparent transition-colors"
    >
      <span>{label}</span>
      {hint && <span className="text-[10px] font-mono text-ink-3">{hint}</span>}
    </button>
  )

  return (
    <div
      ref={rootRef}
      className="pop-in glass-bar absolute bottom-6 right-6 z-30 flex flex-col items-center gap-0.5 rounded-[22px] p-1.5"
      onMouseDown={(e) => e.stopPropagation()}
    >
      {open && (
        <div className="pop-in glass-bar absolute bottom-full right-0 mb-2 w-[196px] rounded-[12px] p-1">
          <Row label="Zoom to fit" hint="Ctrl 1" onClick={onFit} disabled={!hasItems} />
          <Row label="Zoom to selection" hint="Ctrl 2" onClick={onFitSelection} disabled={!hasSelection} />
          <span className="block h-px my-1 mx-2 bg-[var(--border-2)]" />
          {ZOOM_PRESETS.map((p) => (
            <Row
              key={p}
              label={`${p * 100}%`}
              hint={p === 1 ? 'Ctrl 0' : undefined}
              onClick={() => onZoomTo(p)}
            />
          ))}
        </div>
      )}
      <ZBtn icon={Plus} label="Zoom in" onClick={onIn} disabled={zoom >= ZOOM_MAX} />
      <button
        onClick={() => setOpen((v) => !v)}
        title="Zoom levels"
        aria-haspopup="menu"
        aria-expanded={open}
        className={`grid place-items-center w-10 h-8 text-[12px] font-medium tabular-nums rounded-lg transition-colors ${
          open ? 'bg-[var(--sand-hover)] text-ink' : 'text-ink hover:bg-[var(--sand-hover)]'
        }`}
      >
        {Math.round(zoom * 100)}%
      </button>
      <ZBtn icon={Minus} label="Zoom out" onClick={onOut} disabled={zoom <= ZOOM_MIN} />
      <span className="h-px w-6 my-1 bg-[var(--border-2)]" />
      <ZBtn icon={ArrowsIn} label="Zoom to fit (Ctrl 1)" onClick={onFit} disabled={!hasItems} />
    </div>
  )
}
