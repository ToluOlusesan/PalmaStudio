import { arrangeFrame } from '../utils/frameLayout.js'
import { create } from 'zustand'
import { uid } from '../utils/id.js'

// Live canvas state for whichever board is open (Dump Board / Focus).
// Deliberately does NOT persist itself — sessionStore serialises it on a
// debounce. Keeping it flat keeps drag/resize updates cheap.
const initial = {
  panX: 0,
  panY: 0,
  zoom: 1,
  items: [],
  selectedIds: [],
  maxZ: 0,
  tool: 'select', // 'select' | 'pan' | 'link' (drag from an item draws a connector)
  edges: [], // connectors between items: { id, from, to, label? }
  selectedEdgeId: null, // currently-selected connector
  linking: null, // in-progress connector drag: { fromId, x, y } (canvas coords)
  past: [], // undo stack — snapshots of { items, maxZ, edges }
  future: [], // redo stack
  hoverItemId: null, // item under the pointer (lights its connectors)
  dropTargetGroupId: null, // group highlighted as a drop target during a drag
  draggingItems: false, // true while items are being dragged (hides overlays)
  dragFrom: null, // { id: {x,y} } pre-drag positions while items are dragged (see groupBoxes)
  gliding: false, // true while a frame re-flow animates (the board arms its glide transition)
}

const HISTORY_CAP = 60
const snap = (s) => ({ items: s.items, maxZ: s.maxZ, edges: s.edges })

// Frame colours for groups — one of the few sanctioned places colour appears
// (with notes and swatches). Cream is intentionally omitted (too close to the accent).
export const GROUP_COLORS = ['#D85C53', '#D89A4E', '#5FA968', '#5B8BC4', '#9B7BC4', '#C45B8B']
// Picker swatches: the auto-assigned set plus a few extras that are only ever
// chosen by hand (auto-assignment stays on GROUP_COLORS).
export const FRAME_SWATCHES = [...GROUP_COLORS, '#D4B83C', '#4FA3A5', '#9A7455', '#8A8A8A']

// Pick the least-used frame colour so adjacent groups stay visually distinct.
const pickGroupColor = (items) => {
  const counts = new Map(GROUP_COLORS.map((c) => [c, 0]))
  const seen = new Set()
  for (const it of items) {
    if (it.groupId && it.groupColor && !seen.has(it.groupId)) {
      seen.add(it.groupId)
      counts.set(it.groupColor, (counts.get(it.groupColor) || 0) + 1)
    }
  }
  let best = GROUP_COLORS[0]
  let min = Infinity
  for (const c of GROUP_COLORS) {
    const n = counts.get(c) || 0
    if (n < min) {
      min = n
      best = c
    }
  }
  return best
}

// Bounding box per group (canvas coords), keyed by groupId. `exclude` skips a
// group. `from` ({ id: {x,y} }, the pre-drag positions during an item drag)
// measures a frame as it was before the drag: dragged members count at their
// start positions, so the frame holds its shape and "still inside" means
// inside the frame you picked the item up from. A frame whose members are ALL
// being dragged is moving as a whole and is left out (it can't be its own
// drop target).
export const groupBoxes = (items, exclude, from) => {
  let staying = null
  if (from) {
    staying = new Set()
    for (const it of items) if (it.groupId && !from[it.id]) staying.add(it.groupId)
  }
  const m = new Map()
  for (const it of items) {
    if (!it.groupId || it.groupId === exclude) continue
    let { x, y } = it
    if (from?.[it.id]) {
      if (!staying.has(it.groupId)) continue
      x = from[it.id].x
      y = from[it.id].y
    }
    const b = m.get(it.groupId)
    if (b) {
      b.minX = Math.min(b.minX, x)
      b.minY = Math.min(b.minY, y)
      b.maxX = Math.max(b.maxX, x + it.width)
      b.maxY = Math.max(b.maxY, y + it.height)
    } else {
      m.set(it.groupId, { minX: x, minY: y, maxX: x + it.width, maxY: y + it.height })
    }
  }
  return m
}

// Expand a set of ids to include every item that shares a group with any of
// them, so grouped items always select / move / delete as one unit.
const withGroupMates = (items, ids) => {
  const out = new Set(ids)
  const groups = new Set(
    items.filter((it) => out.has(it.id) && it.groupId).map((it) => it.groupId)
  )
  if (groups.size) {
    for (const it of items) if (it.groupId && groups.has(it.groupId)) out.add(it.id)
  }
  return [...out]
}

export const useCanvasStore = create((set, get) => ({
  ...initial,

  // Replace whole state when a session/module loads. Clears history.
  hydrate: (board = {}) =>
    set({
      panX: board.panX ?? 0,
      panY: board.panY ?? 0,
      zoom: board.zoom ?? 1,
      items: board.items ?? [],
      maxZ: board.maxZ ?? (board.items?.length || 0),
      edges: board.edges ?? [],
      selectedIds: [],
      selectedEdgeId: null,
      linking: null,
      past: [],
      future: [],
    }),

  reset: () => set({ ...initial }),

  setPan: (panX, panY) => set({ panX, panY }),
  setZoom: (zoom) => set({ zoom }),
  // Pan + zoom in one update, so a pinch frame costs one board render, not two.
  setView: (panX, panY, zoom) => set({ panX, panY, zoom }),
  setTool: (tool) => set({ tool }),

  // ---- Undo / redo -------------------------------------------------------
  // pushHistory() snapshots the CURRENT items before a mutation. Callers invoke
  // it once per discrete action (an add, a delete, the start of a drag/resize,
  // a Tidy). Continuous updates (a drag in flight) call it once, not per frame.
  pushHistory: () =>
    set((s) => ({
      past: [...s.past.slice(-(HISTORY_CAP - 1)), snap(s)],
      future: [],
    })),

  undo: () =>
    set((s) => {
      if (!s.past.length) return {}
      const prev = s.past[s.past.length - 1]
      const live = new Set(prev.items.map((i) => i.id))
      return {
        items: prev.items,
        maxZ: prev.maxZ,
        edges: prev.edges ?? [],
        past: s.past.slice(0, -1),
        future: [...s.future, snap(s)].slice(-HISTORY_CAP),
        selectedIds: s.selectedIds.filter((id) => live.has(id)),
      }
    }),

  redo: () =>
    set((s) => {
      if (!s.future.length) return {}
      const next = s.future[s.future.length - 1]
      const live = new Set(next.items.map((i) => i.id))
      return {
        items: next.items,
        maxZ: next.maxZ,
        edges: next.edges ?? [],
        future: s.future.slice(0, -1),
        past: [...s.past, snap(s)].slice(-HISTORY_CAP),
        selectedIds: s.selectedIds.filter((id) => live.has(id)),
      }
    }),

  // Batch-apply new positions ([{id,x,y}]) — used by drag, Tidy, Breathe, undo.
  applyPositions: (positions) =>
    set((s) => {
      const byId = new Map(positions.map((p) => [p.id, p]))
      return {
        items: s.items.map((it) => {
          const p = byId.get(it.id)
          return p ? { ...it, x: p.x, y: p.y } : it
        }),
      }
    }),

  // Shift a set of items by a delta (arrow-key nudge). Caller handles history.
  moveBy: (ids, dx, dy) =>
    set((s) => {
      const sel = new Set(ids)
      return {
        items: s.items.map((it) =>
          sel.has(it.id) ? { ...it, x: it.x + dx, y: it.y + dy } : it
        ),
      }
    }),

  addItem: (partial) => {
    get().pushHistory()
    const maxZ = get().maxZ + 1
    const item = {
      id: uid('item'),
      type: 'note',
      x: 0,
      y: 0,
      width: 160,
      height: 120,
      zIndex: maxZ,
      label: '',
      ...partial,
    }
    set((s) => ({ items: [...s.items, item], maxZ, selectedIds: [item.id] }))
    return item.id
  },

  // Add several items in one undo step; selects them. Used by paste / duplicate.
  addItems: (partials = []) => {
    if (!partials.length) return []
    get().pushHistory()
    let maxZ = get().maxZ
    const items = partials.map((p) => ({
      id: uid('item'),
      type: 'note',
      x: 0,
      y: 0,
      width: 160,
      height: 120,
      label: '',
      ...p,
      zIndex: ++maxZ,
    }))
    const ids = items.map((it) => it.id)
    set((s) => ({ items: [...s.items, ...items], maxZ, selectedIds: ids }))
    return ids
  },

  updateItem: (id, patch) =>
    set((s) => ({
      items: s.items.map((it) => (it.id === id ? { ...it, ...patch } : it)),
    })),

  // Apply a set of item patches in one store update. Batch canvas actions use
  // this during a drag so every selected item stays in sync on the same frame.
  updateItems: (patches = []) => {
    if (!patches.length) return
    const byId = new Map(patches.map(({ id, ...patch }) => [id, patch]))
    set((s) => ({
      items: s.items.map((it) => (byId.has(it.id) ? { ...it, ...byId.get(it.id) } : it)),
    }))
  },

  deleteItem: (id) => {
    get().pushHistory()
    set((s) => ({
      items: s.items.filter((it) => it.id !== id),
      selectedIds: s.selectedIds.filter((x) => x !== id),
      edges: s.edges.filter((e) => e.from !== id && e.to !== id),
    }))
  },

  // Remove several items at once (multi-select delete) — one undo entry. Also
  // prunes any connectors that touched a removed item.
  // Remove some items and add others as ONE undo step (re-sampling a frame's
  // palette swaps its old swatch row for a new one). Selects the new items
  // unless `select: false` (the palette strip keeps its picture selected).
  replaceItems: (removeIds = [], partials = [], { select = true } = {}) => {
    if (!removeIds.length && !partials.length) return []
    get().pushHistory()
    const kill = new Set(removeIds)
    let maxZ = get().maxZ
    const added = partials.map((p) => ({ id: uid('item'), label: '', ...p, zIndex: ++maxZ }))
    set((s) => ({
      items: [...s.items.filter((it) => !kill.has(it.id)), ...added],
      edges: s.edges.filter((e) => !kill.has(e.from) && !kill.has(e.to)),
      maxZ,
      selectedIds: select ? added.map((it) => it.id) : s.selectedIds.filter((x) => !kill.has(x)),
      selectedEdgeId: null,
    }))
    return added.map((it) => it.id)
  },

  deleteItems: (ids) => {
    if (!ids || !ids.length) return
    get().pushHistory()
    const kill = new Set(ids)
    set((s) => ({
      items: s.items.filter((it) => !kill.has(it.id)),
      selectedIds: s.selectedIds.filter((x) => !kill.has(x)),
      edges: s.edges.filter((e) => !kill.has(e.from) && !kill.has(e.to)),
    }))
  },

  bringToFront: (id) => {
    const maxZ = get().maxZ + 1
    set((s) => ({
      maxZ,
      items: s.items.map((it) => (it.id === id ? { ...it, zIndex: maxZ } : it)),
    }))
  },

  sendToBack: (id) =>
    set((s) => {
      const minZ = Math.min(0, ...s.items.map((it) => it.zIndex ?? 0))
      return {
        items: s.items.map((it) => (it.id === id ? { ...it, zIndex: minZ - 1 } : it)),
      }
    }),

  // A click selects (or Shift-toggles) just that item — frame members too, so
  // a frame's contents can be rearranged one by one. The frame as a whole is
  // selected and moved by its title chip (or a marquee, which snaps to frames).
  select: (id, additive = false) =>
    set((s) => {
      if (!additive) return { selectedIds: [id], selectedEdgeId: null }
      const cur = new Set(s.selectedIds)
      if (cur.has(id)) cur.delete(id)
      else cur.add(id)
      return { selectedIds: [...cur], selectedEdgeId: null }
    }),

  // Replace the whole selection (marquee, select-all). Snaps to whole groups.
  setSelection: (ids) =>
    set((s) => ({ selectedIds: withGroupMates(s.items, ids), selectedEdgeId: null })),

  clearSelection: () => set({ selectedIds: [], selectedEdgeId: null }),

  // ---- Connectors --------------------------------------------------------
  // A line between two items. Drag from an item's link handle onto another.
  addEdge: (from, to, { history = true } = {}) => {
    if (!from || !to || from === to) return
    const dup = get().edges.some(
      (e) => (e.from === from && e.to === to) || (e.from === to && e.to === from)
    )
    if (dup) return
    if (history) get().pushHistory()
    const id = uid('edge')
    set((s) => ({ edges: [...s.edges, { id, from, to, style: 'curve', endCap: 'arrow', fresh: true }], selectedEdgeId: id, selectedIds: [] }))
    // `fresh` drives the one-shot draw-in animation; drop it once it has played.
    setTimeout(() => set((s) => ({ edges: s.edges.map((e) => (e.id === id ? (({ fresh, ...rest }) => rest)(e) : e)) })), 500)
    return id
  },

  // Patch a connector. history:false for continuous drags (caller pushed once).
  updateEdge: (id, patch, { history = true } = {}) => {
    if (!id) return
    if (history) get().pushHistory()
    set((s) => ({ edges: s.edges.map((e) => (e.id === id ? { ...e, ...patch } : e)) }))
  },

  removeEdge: (id) => {
    if (!id) return
    get().pushHistory()
    set((s) => ({
      edges: s.edges.filter((e) => e.id !== id),
      selectedEdgeId: s.selectedEdgeId === id ? null : s.selectedEdgeId,
    }))
  },

  // Break every link touching the given items — one undo step, and a no-op
  // (no history entry) when none of them is linked.
  breakLinks: (ids) => {
    const kill = new Set(ids || [])
    const { edges } = get()
    if (!edges.some((e) => kill.has(e.from) || kill.has(e.to))) return
    get().pushHistory()
    set((s) => ({
      edges: s.edges.filter((e) => !kill.has(e.from) && !kill.has(e.to)),
      selectedEdgeId: null,
    }))
  },

  setEdgeLabel: (id, label) => {
    get().pushHistory()
    const l = (label || '').trim()
    set((s) => ({
      edges: s.edges.map((e) => (e.id === id ? { ...e, label: l || undefined } : e)),
    }))
  },

  selectEdge: (id) => set({ selectedEdgeId: id, selectedIds: [] }),

  setLinking: (v) => set((s) => (s.linking === v ? {} : { linking: v })),

  // ---- Grouping ----------------------------------------------------------
  // Tag a set of items with a shared groupId (+ a frame colour) so they behave
  // as one unit. group() needs ≥2 items; ungroup() clears every group touched.
  group: (ids) => {
    if (!ids || ids.length < 1) return
    get().pushHistory()
    const gid = uid('group')
    const color = pickGroupColor(get().items)
    const sel = new Set(ids)
    set((s) => ({
      items: s.items.map((it) =>
        sel.has(it.id) ? { ...it, groupId: gid, groupColor: color } : it
      ),
    }))
  },

  ungroup: (ids) => {
    const cur = get().items
    const sel = new Set(ids || [])
    const groups = new Set(cur.filter((it) => sel.has(it.id) && it.groupId).map((it) => it.groupId))
    if (!groups.size) return
    get().pushHistory()
    set((s) => ({
      items: s.items.map((it) =>
        it.groupId && groups.has(it.groupId)
          ? { ...it, groupId: undefined, groupColor: undefined, groupName: undefined, groupLayout: undefined }
          : it
      ),
    }))
  },

  // Pull a single item out of its group, leaving the rest grouped. If that would
  // leave the group with fewer than 2 members, dissolve the group entirely.
  removeFromGroup: (id) => {
    const items = get().items
    const item = items.find((it) => it.id === id)
    if (!item || !item.groupId) return
    const gid = item.groupId
    const remaining = items.filter((it) => it.groupId === gid && it.id !== id)
    const dissolve = remaining.length < 1
    get().pushHistory()
    set((s) => ({
      items: s.items.map((it) => {
        if (it.id === id || (dissolve && it.groupId === gid)) {
          return { ...it, groupId: undefined, groupColor: undefined, groupName: undefined, groupLayout: undefined }
        }
        return it
      }),
    }))
  },

  // Add items to an existing group, inheriting its frame colour + name. No
  // history of its own — it rides on the drag's single undo entry (caller pushed).
  addToGroup: (ids, groupId) => {
    if (!ids?.length || !groupId) return
    const member = get().items.find((it) => it.groupId === groupId)
    if (!member) return
    const { groupColor, groupName, groupLayout } = member
    const sel = new Set(ids)
    // (Templates were removed in 1.4.1; nothing creates placeholders now, but
    // boards saved under 1.4.0 still carry them — keep this path working.)
    // Template placeholder slots give way to real references: each incoming
    // item takes the next free slot's position and the slot is removed.
    const slots = get().items.filter((it) => it.groupId === groupId && it.placeholder && !sel.has(it.id))
    const take = new Map()
    ids.forEach((id, i) => { if (slots[i]) take.set(id, slots[i]) })
    const dead = new Set([...take.values()].map((p) => p.id))
    set((s) => ({
      items: s.items
        .filter((it) => !dead.has(it.id))
        .map((it) => {
          if (!sel.has(it.id)) return it
          const slot = take.get(it.id)
          return { ...it, groupId, groupColor, groupName, groupLayout, ...(slot ? { x: slot.x, y: slot.y } : {}) }
        }),
      edges: s.edges.filter((e) => !dead.has(e.from) && !dead.has(e.to)),
    }))
    if (groupLayout && groupLayout !== 'free') get().arrangeGroup(groupId)
  },

  // Dragged out of their frame: drop the frame tags without dissolving what's
  // left. No history — it rides on the drag's undo entry.
  releaseFromGroup: (ids) => {
    const sel = new Set(ids || [])
    if (!sel.size) return
    set((s) => ({
      items: s.items.map((it) =>
        sel.has(it.id) && it.groupId
          ? { ...it, groupId: undefined, groupColor: undefined, groupName: undefined, groupLayout: undefined }
          : it
      ),
    }))
  },

  // ---- Frames (groups with a layout) ------------------------------------
  // Set a frame's layout and arrange it once (one undo step). 'free' just
  // records the choice — members stay where they are.
  setGroupLayout: (groupId, mode) => {
    if (!groupId) return
    get().pushHistory()
    set((s) => ({ items: s.items.map((it) => (it.groupId === groupId ? { ...it, groupLayout: mode } : it)) }))
    get().arrangeGroup(groupId)
  },
  // Re-apply a frame's stored layout (no history: callers already pushed).
  arrangeGroup: (groupId, origin) => {
    const members = get().items.filter((it) => it.groupId === groupId)
    const mode = members[0]?.groupLayout || 'free'
    const patches = arrangeFrame(members, mode, origin)
    if (patches.length) {
      get().updateItems(patches)
      get().clearFrameOverlap(groupId)
    }
  },
  // A layout can grow a frame into its neighbours. Shove whatever now overlaps
  // it (whole frames, or loose items) to the right, cascading, so arranging one
  // frame never piles it onto another.
  clearFrameOverlap: (groupId) => {
    const PAD = 20
    const GAP = 48
    const boxOf = (arr) => ({
      x0: Math.min(...arr.map((m) => m.x)) - (arr[0].groupId ? PAD : 0),
      y0: Math.min(...arr.map((m) => m.y)) - (arr[0].groupId ? PAD : 0),
      x1: Math.max(...arr.map((m) => m.x + m.width)) + (arr[0].groupId ? PAD : 0),
      y1: Math.max(...arr.map((m) => m.y + m.height)) + (arr[0].groupId ? PAD : 0),
    })
    const hit = (a, b) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1
    let queue = [groupId]
    const moved = new Set([groupId])
    for (let guard = 0; queue.length && guard < 50; guard++) {
      const key = queue.shift()
      const items = get().items
      const units = new Map()
      for (const it of items) {
        const k = it.groupId || it.id
        if (!units.has(k)) units.set(k, [])
        units.get(k).push(it)
      }
      const src = boxOf(units.get(key) || [])
      for (const [k, arr] of units) {
        if (moved.has(k) || arr.some((m) => m.locked)) continue
        const b = boxOf(arr)
        if (!hit(src, b)) continue
        // Units starting right of the frame's left edge go right; ones that
        // start further left (sitting below/above it) go down instead.
        const right = b.x0 >= src.x0
        const dx = right ? src.x1 + GAP - b.x0 : 0
        const dy = right ? 0 : src.y1 + GAP - b.y0
        const ids = new Set(arr.map((m) => m.id))
        get().moveBy([...ids], dx, dy)
        moved.add(k)
        queue.push(k)
      }
    }
  },
  // `history: false` is for live colour-picker scrubbing — the caller pushes one
  // undo entry when the picker opens so a drag across the wheel is one step.
  setGroupColor: (groupId, color, { history = true } = {}) => {
    if (!groupId) return
    // Re-picking the current colour must not add an empty undo step (it would
    // also wipe the redo stack).
    if (get().items.find((it) => it.groupId === groupId)?.groupColor === color) return
    if (history) get().pushHistory()
    set((s) => ({ items: s.items.map((it) => (it.groupId === groupId ? { ...it, groupColor: color } : it)) }))
  },

  // Rename a group — sets (or clears) groupName on every member.
  renameGroup: (groupId, name) => {
    if (!groupId) return
    const trimmed = (name || '').trim()
    get().pushHistory()
    set((s) => ({
      items: s.items.map((it) =>
        it.groupId === groupId ? { ...it, groupName: trimmed || undefined } : it
      ),
    }))
  },

  // ---- Align / distribute / lock ----------------------------------------
  // Align selected (unlocked) items to a shared edge or centre of their bbox.
  // mode: left | hcenter | right | top | vmiddle | bottom.
  alignSelected: (mode) => {
    const ids = new Set(get().selectedIds)
    const sel = get().items.filter((it) => ids.has(it.id) && !it.locked)
    if (sel.length < 2) return
    const minX = Math.min(...sel.map((i) => i.x))
    const maxX = Math.max(...sel.map((i) => i.x + i.width))
    const minY = Math.min(...sel.map((i) => i.y))
    const maxY = Math.max(...sel.map((i) => i.y + i.height))
    const cx = (minX + maxX) / 2
    const cy = (minY + maxY) / 2
    const alignX = mode === 'left' || mode === 'right' || mode === 'hcenter'

    // 1) Move each item onto the shared edge / centre line.
    const placed = sel.map((it) => {
      let { x, y } = it
      if (mode === 'left') x = minX
      else if (mode === 'right') x = maxX - it.width
      else if (mode === 'hcenter') x = cx - it.width / 2
      else if (mode === 'top') y = minY
      else if (mode === 'bottom') y = maxY - it.height
      else if (mode === 'vmiddle') y = cy - it.height / 2
      return { id: it.id, x, y, width: it.width, height: it.height }
    })

    // 2) Collapsing onto a line stacks anything that shared the other axis. Sweep
    // the free axis in order and push overlaps apart with a small gutter so
    // aligned items form a tidy row/column instead of piling up. Items that were
    // already spread out keep their spacing (only true overlaps get nudged).
    const GUT = 12
    if (alignX) {
      placed.sort((a, b) => a.y - b.y)
      let end = -Infinity
      for (const p of placed) {
        if (p.y < end) p.y = end
        end = p.y + p.height + GUT
      }
    } else {
      placed.sort((a, b) => a.x - b.x)
      let end = -Infinity
      for (const p of placed) {
        if (p.x < end) p.x = end
        end = p.x + p.width + GUT
      }
    }

    get().pushHistory()
    const at = new Map(placed.map((p) => [p.id, { x: Math.round(p.x), y: Math.round(p.y) }]))
    set((s) => ({ items: s.items.map((it) => (at.has(it.id) ? { ...it, ...at.get(it.id) } : it)) }))
  },

  // Even spacing between selected (unlocked) items along an axis ('h' | 'v').
  distributeSelected: (axis) => {
    const ids = new Set(get().selectedIds)
    const sel = get().items.filter((it) => ids.has(it.id) && !it.locked)
    if (sel.length < 3) return
    const horiz = axis === 'h'
    const sorted = [...sel].sort((a, b) => (horiz ? a.x - b.x : a.y - b.y))
    const first = sorted[0]
    const last = sorted[sorted.length - 1]
    const span = horiz
      ? last.x + last.width - first.x
      : last.y + last.height - first.y
    const total = sorted.reduce((s, i) => s + (horiz ? i.width : i.height), 0)
    // Even gap between items. When the items are larger than the span between the
    // first and last (they were bunched up), this would go negative and pile them
    // on top of each other — so fall back to a fixed gutter that keeps them apart.
    const rawGap = (span - total) / (sorted.length - 1)
    const gap = rawGap >= 0 ? rawGap : 12
    get().pushHistory()
    let cursor = horiz ? first.x : first.y
    const at = new Map()
    for (const it of sorted) {
      at.set(it.id, Math.round(cursor))
      cursor += (horiz ? it.width : it.height) + gap
    }
    set((s) => ({
      items: s.items.map((it) =>
        at.has(it.id) ? { ...it, [horiz ? 'x' : 'y']: at.get(it.id) } : it
      ),
    }))
  },

  // Lock / unlock the given items as one undo step. If any are unlocked, lock
  // all; otherwise unlock all. Locked items can't be dragged or resized.
  toggleLock: (ids) => {
    const sel = new Set(ids || [])
    const cur = get().items.filter((it) => sel.has(it.id))
    if (!cur.length) return
    const lock = cur.some((it) => !it.locked)
    get().pushHistory()
    set((s) => ({
      items: s.items.map((it) => (sel.has(it.id) ? { ...it, locked: lock } : it)),
    }))
  },

  // Drop hit-test: the id of the group whose padded box contains (x,y),
  // excluding `exclude` (the dragged item's own group). null if none.
  // `from`: pre-drag positions during an item drag (see groupBoxes).
  groupAt: (x, y, exclude, from) => {
    const PAD = 20 // = the frame's drawn padding, so the whole tint is a target
    for (const [gid, b] of groupBoxes(get().items, exclude, from)) {
      if (x >= b.minX - PAD && x <= b.maxX + PAD && y >= b.minY - PAD && y <= b.maxY + PAD) {
        return gid
      }
    }
    return null
  },

  setHoverItem: (id) => set((s) => (s.hoverItemId === id ? {} : { hoverItemId: id })),
  setDropTarget: (groupId) =>
    set((s) => (s.dropTargetGroupId === groupId ? {} : { dropTargetGroupId: groupId })),

  setDraggingItems: (v, from = null) =>
    set((s) => (s.draggingItems === v && s.dragFrom === from ? {} : { draggingItems: v, dragFrom: v ? from : null })),
  setGliding: (v) => set((s) => (s.gliding === v ? {} : { gliding: v })),

  // Drop a label that was never written. If it's the newest change, its
  // creation's undo entry goes too, so Ctrl Z doesn't bring back an invisible
  // empty label.
  discardItem: (id) =>
    set((s) => {
      const top = s.past[s.past.length - 1]
      const fresh = top && !top.items.some((it) => it.id === id) && top.items.length === s.items.length - 1
      return {
        items: s.items.filter((it) => it.id !== id),
        selectedIds: s.selectedIds.filter((x) => x !== id),
        edges: s.edges.filter((e) => e.from !== id && e.to !== id),
        ...(fresh ? { past: s.past.slice(0, -1) } : {}),
      }
    }),

  // Serialisable snapshot for the session file.
  snapshot: () => {
    const { panX, panY, zoom, items, maxZ, edges } = get()
    // Object URLs (blob:) are session-scoped — they die when the app closes, so
    // we never write them to disk. The item keeps its path, label, geometry and
    // poster, and reloads as a missing-file placeholder rather than a dead link.
    // Stable refs (data:, asset:) are persisted untouched.
    // A label still being written when the window closes has no text yet —
    // there's nothing to keep, so it isn't saved (nor are links to it).
    const blank = new Set(items.filter((it) => it.type === 'label' && !String(it.content || '').trim()).map((it) => it.id))
    const persisted = items
      .filter((it) => !blank.has(it.id))
      .map((it) =>
        typeof it.src === 'string' && it.src.startsWith('blob:')
          ? { ...it, src: undefined, missing: true }
          : it
      )
    const keptEdges = edges.filter((e) => !blank.has(e.from) && !blank.has(e.to))
    return { panX, panY, zoom, items: persisted, maxZ, edges: keptEdges.map(({ fresh, ...e }) => e) }
  },
}))
