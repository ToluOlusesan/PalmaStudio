// Real canvas thumbnails without a DOM-capture library. We draw the board's
// image items onto an offscreen canvas at their relative positions (cover-
// cropped, z-ordered) over the monochrome base. Produces a genuine miniature of
// the layout for dashboard cards.

import { cropSourceRect } from './cropGeometry.js'
import { connectorGeometry, pointAt } from './connectorPath.js'
import { migrateItems, inkOn } from './migrateItems.js'

const BG = '#f5f5f5'
const MAX = 480 // longest edge of the output thumbnail

// Theme-aware render palette. Defaults (light) match every existing caller
// (dashboard thumbnails, board PNG/PDF exports) byte-for-byte; `dark` is opt-in
// via the `theme` option, used by the Process Brief's dark export.
const THEME = {
  light: { bg: '#f5f5f5', ink: '#0a0a0a', inkSoft: 'rgba(10,10,10,0.12)', inkMute: 'rgba(10,10,10,0.45)', card: '#ffffff', connector: 'rgba(10,10,10,0.42)' },
  dark: { bg: '#151515', ink: '#f4f4f4', inkSoft: 'rgba(244,244,244,0.16)', inkMute: 'rgba(244,244,244,0.5)', card: '#262626', connector: 'rgba(255,255,255,0.62)' },
}

// Frame chrome, in canvas px — mirrors the board (DumpBoard's FRAME_PAD, the
// title chip above the outline).
const FRAME_PAD = 20
const FRAME_TITLE = 30

// Safety ceilings for the export canvas — kept under Chromium's limits so a
// high-res export can never silently come back blank.
const MAX_EDGE = 14000 // px per side
const MAX_AREA = 130e6 // ~130 megapixels total

function loadImage(src) {
  return new Promise((res) => {
    const img = new Image()
    img.crossOrigin = 'anonymous'
    img.onload = () => res(img)
    img.onerror = () => res(null)
    img.src = src
  })
}

// Draw `img` into the box (dx,dy,dw,dh) exactly as the board shows it: through
// the item's own crop when it has one, otherwise centre-cover (which is what an
// uncropped card is doing anyway).
function drawItemImage(ctx, img, it, dx, dy, dw, dh) {
  const rect = cropSourceRect(it, img.width, img.height)
  if (rect) return ctx.drawImage(img, rect.sx, rect.sy, rect.sw, rect.sh, dx, dy, dw, dh)
  drawCover(ctx, img, dx, dy, dw, dh)
}

// Draw `img` to cover the box (dx,dy,dw,dh) — crops overflow like object-cover.
function drawCover(ctx, img, dx, dy, dw, dh) {
  const ir = img.width / img.height
  const br = dw / dh
  let sx = 0
  let sy = 0
  let sw = img.width
  let sh = img.height
  if (ir > br) {
    sw = img.height * br
    sx = (img.width - sw) / 2
  } else {
    sh = img.width / br
    sy = (img.height - sh) / 2
  }
  ctx.drawImage(img, sx, sy, sw, sh, dx, dy, dw, dh)
}

// Connectors drawn with the board's own geometry (utils/connectorPath.js) —
// curve / elbow / straight, bend, dashes, end caps and the label pill — so an
// export shows the links exactly as they sit on the board. `ctx` is already in
// canvas coordinates (see renderBoard's transform), so widths are canvas px.
function drawEdges(ctx, edges, items, theme = 'light') {
  if (!edges?.length) return
  const pal = THEME[theme] || THEME.light
  const byId = new Map(items.map((it) => [it.id, it]))
  ctx.save()
  ctx.strokeStyle = pal.connector
  ctx.fillStyle = pal.connector
  ctx.lineWidth = 1.5
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  const cap = (kind, tip, from) => {
    if (!kind || kind === 'none') return
    if (kind === 'dot') {
      ctx.beginPath()
      ctx.arc(tip.x, tip.y, 3, 0, Math.PI * 2)
      ctx.fill()
      return
    }
    const ang = Math.atan2(tip.y - from.y, tip.x - from.x)
    const len = 7
    const spread = Math.PI / 5.5
    ctx.save()
    ctx.setLineDash([])
    ctx.beginPath()
    ctx.moveTo(tip.x - len * Math.cos(ang - spread), tip.y - len * Math.sin(ang - spread))
    ctx.lineTo(tip.x, tip.y)
    ctx.lineTo(tip.x - len * Math.cos(ang + spread), tip.y - len * Math.sin(ang + spread))
    ctx.stroke()
    ctx.restore()
  }
  for (const e of edges) {
    const a = byId.get(e.from)
    const b = byId.get(e.to)
    if (!a || !b) continue
    const g = connectorGeometry(a, b, e)
    ctx.setLineDash(e.dashed ? [6, 5] : [])
    ctx.stroke(new Path2D(g.d))
    const pts = g.points
    cap(e.endCap ?? 'arrow', pts[pts.length - 1], pts[Math.max(0, pts.length - 3)])
    cap(e.startCap, pts[0], pts[Math.min(pts.length - 1, 2)])
    if (e.label?.trim()) {
      const m = pointAt(pts, e.labelT ?? 0.5)
      ctx.setLineDash([])
      ctx.font = '11px Inter, system-ui, sans-serif'
      const tw = Math.min(180, ctx.measureText(e.label).width + 16)
      const th = 20
      roundRect(ctx, m.x - tw / 2, m.y - th / 2, tw, th, 6)
      ctx.fillStyle = pal.card
      ctx.fill()
      ctx.lineWidth = 0.6
      ctx.strokeStyle = pal.inkSoft
      ctx.stroke()
      ctx.fillStyle = pal.ink
      ctx.textBaseline = 'middle'
      ctx.textAlign = 'center'
      ctx.fillText(e.label, m.x, m.y + 0.5, tw - 12)
      ctx.textAlign = 'left'
      ctx.lineWidth = 1.5
      ctx.strokeStyle = pal.connector
      ctx.fillStyle = pal.connector
    }
  }
  ctx.restore()
}

// Frame boxes (canvas coords) for the frames that have a member in `items`,
// measured over ALL their members so a frame is never drawn cut short.
function frameBoxes(items, allItems = items) {
  const ids = new Set(items.map((it) => it.groupId).filter(Boolean))
  const m = new Map()
  for (const it of allItems) {
    if (!it.groupId || !ids.has(it.groupId) || it.placeholder) continue
    const g = m.get(it.groupId)
    if (g) {
      g.minX = Math.min(g.minX, it.x)
      g.minY = Math.min(g.minY, it.y)
      g.maxX = Math.max(g.maxX, it.x + it.width)
      g.maxY = Math.max(g.maxY, it.y + it.height)
      g.count++
    } else {
      m.set(it.groupId, { id: it.groupId, minX: it.x, minY: it.y, maxX: it.x + it.width, maxY: it.y + it.height, color: it.groupColor || '#8a8a8a', name: it.groupName || '', count: 1 })
    }
  }
  return [...m.values()]
}

// A frame as the board paints it: a colour wash, an outline in the frame
// colour, and the tinted title chip (dot, name, member count) above it.
function drawFrame(ctx, f, theme = 'light') {
  const pal = THEME[theme] || THEME.light
  const x = f.minX - FRAME_PAD
  const y = f.minY - FRAME_PAD
  const w = f.maxX - f.minX + FRAME_PAD * 2
  const h = f.maxY - f.minY + FRAME_PAD * 2
  ctx.save()
  roundRect(ctx, x, y, w, h, 16)
  ctx.globalAlpha = 0.09
  ctx.fillStyle = f.color
  ctx.fill()
  ctx.globalAlpha = 0.75
  ctx.lineWidth = 1.5
  ctx.strokeStyle = f.color
  ctx.stroke()
  // Title chip
  ctx.globalAlpha = 1
  ctx.font = '500 12px Inter, system-ui, sans-serif'
  const name = f.name || 'Untitled frame'
  const nameW = Math.min(200, ctx.measureText(name).width)
  ctx.font = '12px Inter, system-ui, sans-serif'
  const countW = ctx.measureText(String(f.count)).width
  const cw = 6 + 12 + 6 + nameW + 6 + countW + 8
  const cy = y - 6 - 24
  roundRect(ctx, x, cy, cw, 24, 6)
  ctx.globalAlpha = 0.16
  ctx.fillStyle = f.color
  ctx.fill()
  ctx.globalAlpha = 1
  ctx.beginPath()
  ctx.arc(x + 6 + 6, cy + 12, 6, 0, Math.PI * 2)
  ctx.fillStyle = f.color
  ctx.fill()
  ctx.textBaseline = 'middle'
  ctx.font = '500 12px Inter, system-ui, sans-serif'
  ctx.fillStyle = f.name ? pal.ink : pal.inkMute
  ctx.fillText(name, x + 24, cy + 12.5, 200)
  ctx.font = '12px Inter, system-ui, sans-serif'
  ctx.fillStyle = pal.inkMute
  ctx.fillText(String(f.count), x + 24 + nameW + 6, cy + 12.5)
  ctx.restore()
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath()
  ctx.moveTo(x + r, y)
  ctx.arcTo(x + w, y, x + w, y + h, r)
  ctx.arcTo(x + w, y + h, x, y + h, r)
  ctx.arcTo(x, y + h, x, y, r)
  ctx.arcTo(x, y, x + w, y, r)
  ctx.closePath()
}

// Word-wrap `text` to `maxWidth`, honouring explicit newlines.
function wrapText(ctx, text, maxWidth) {
  const out = []
  for (const para of String(text).split('\n')) {
    const words = para.split(/\s+/).filter(Boolean)
    if (!words.length) {
      out.push('')
      continue
    }
    let line = ''
    for (const word of words) {
      const test = line ? line + ' ' + word : word
      if (ctx.measureText(test).width > maxWidth && line) {
        out.push(line)
        line = word
      } else {
        line = test
      }
    }
    out.push(line)
  }
  return out
}

// Draw a note as a text card in its own tint (a fixed marker colour, the same
// under any theme) with ink picked for contrast, at the note's own type size
// and em padding — matching NoteItem (an untinted note is white paper).
function drawTextCard(ctx, it, x, y, w, h, scale = 1, theme = 'light') {
  const pal = THEME[theme] || THEME.light
  roundRect(ctx, x, y, w, h, 6 * scale)
  const tint = it.color || '#ffffff'
  ctx.fillStyle = tint
  ctx.fill()
  ctx.lineWidth = Math.max(1, 0.6 * scale)
  ctx.strokeStyle = pal.inkSoft
  ctx.stroke()

  const fontPx = (it.fontSize || 13) * scale
  const pad = fontPx * 0.9
  ctx.font = `${fontPx}px Inter, system-ui, sans-serif`
  ctx.textBaseline = 'top'
  ctx.fillStyle = inkOn(tint)
  const lines = wrapText(ctx, it.content || '', w - pad * 2)
  const lh = fontPx * 1.6
  let ty = y + pad
  for (const ln of lines) {
    if (ty + lh > y + h - pad * 0.5) break
    ctx.fillText(ln, x + pad, ty)
    ty += lh
  }
}

// A colour swatch: the filled circle and its hex underneath, as on the board.
function drawSwatch(ctx, it, theme = 'light') {
  const pal = THEME[theme] || THEME.light
  const d = Math.min(it.width, it.height)
  const r = d / 2
  ctx.save()
  ctx.beginPath()
  ctx.arc(it.x + it.width / 2, it.y + r, r, 0, Math.PI * 2)
  ctx.fillStyle = it.color || '#888888'
  ctx.fill()
  ctx.lineWidth = 1
  ctx.strokeStyle = pal.inkSoft
  ctx.stroke()
  const fs = Math.max(9, d * 0.15)
  ctx.font = `${fs}px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'top'
  ctx.fillStyle = pal.inkMute
  ctx.fillText((it.color || '').toUpperCase(), it.x + it.width / 2, it.y + d + d * 0.08)
  ctx.restore()
}

// A label is bare text — no card — in the theme ink, matching LabelItem: its
// own type size (18px by default), weight 500, 1.35 line height, and the
// 0.45em × 0.22em inset.
function drawLabel(ctx, it, x, y, scale = 1, theme = 'light') {
  const pal = THEME[theme] || THEME.light
  const fontPx = (it.fontSize || 18) * scale
  ctx.font = `500 ${fontPx}px Inter, system-ui, sans-serif`
  ctx.textBaseline = 'top'
  ctx.fillStyle = pal.ink
  const lh = fontPx * 1.35
  String(it.content || '').split('\n').forEach((ln, i) => {
    ctx.fillText(ln, x + 0.45 * fontPx, y + 0.22 * fontPx + (lh - fontPx) / 2 + i * lh)
  })
}

// A clip shows its poster frame (cover-cropped like the card), with a small
// play badge so it still reads as video; no poster → a dark card with the badge.
function drawVideo(ctx, img, it, x, y, w, h) {
  if (img) drawItemImage(ctx, img, it, x, y, w, h)
  else {
    ctx.fillStyle = '#1c1c1c'
    ctx.fillRect(x, y, w, h)
  }
  const r = Math.max(8, Math.min(16, Math.min(w, h) * 0.09))
  const cx = x + w / 2
  const cy = y + h / 2
  ctx.save()
  ctx.fillStyle = 'rgba(10,10,10,0.55)'
  ctx.beginPath()
  ctx.arc(cx, cy, r, 0, Math.PI * 2)
  ctx.fill()
  ctx.fillStyle = '#f5f5f5'
  ctx.beginPath()
  ctx.moveTo(cx - r * 0.3, cy - r * 0.45)
  ctx.lineTo(cx + r * 0.5, cy)
  ctx.lineTo(cx - r * 0.3, cy + r * 0.45)
  ctx.closePath()
  ctx.fill()
  ctx.restore()
}

// The Palma mark (the brand island), kept in sync with components/Logo.jsx.
// viewBox 0 0 1072.85 860.96. We rasterise it from an inline SVG data URL so it
// can be drawn onto the export canvas.
const LOGO_VIEWBOX = { w: 1072.85, h: 860.96 }
const LOGO_PATHS =
  '<path d="m917.93,344.39c-13.59,25.56-27.04,48.06-37.83,71.78-18.23,40.07-30.34,82.03-31.41,126.49-.09,3.69,1.44,8.93,4.11,10.95,56.42,42.71,117.73,75.42,187.73,89.82,6.94,1.43,13.96,2.45,20.97,3.52,6.3.97,12.04,3.01,11.19,10.68-.82,7.38-6.78,9.4-13.08,8.54-16.16-2.2-32.52-3.82-48.3-7.72-65.49-16.19-122.75-48.97-176.08-89.28-61.55-46.53-114.73-101.8-166.07-159.02-19.14-21.34-38.64-42.35-58.21-63.3-5.24-5.61-11.02-10.82-17.08-15.54-15.98-12.46-31.59-13.06-47.21.02-13.18,11.03-25.11,23.63-37.01,36.09-34.47,36.12-67.42,73.79-103.19,108.56-94.39,91.78-202.52,161.76-329.23,200.83-14.11,4.35-28.66,7.3-43.08,10.58-6.47,1.47-13.03.96-14.66-7.03-1.6-7.86,3.92-10.66,10.58-12.28,95.8-23.27,181.65-67.43,260.95-125.07,3.44-2.5,5.71-8.53,6.05-13.09,4.55-61.5-3.13-121.82-18.43-181.33-12.16-47.32-29.5-92.71-51.31-136.4-1.36-2.72-2.89-5.37-4.65-8.63-21.96,12.19-39.52,28.83-54.74,47.99-25.76,32.42-43.14,68.7-49.66,109.92-.46,2.92-3.83,5.38-5.85,8.06-1.88-2.52-4.76-4.78-5.48-7.6-8.93-35.2-1.13-67.86,16.37-98.59,16.7-29.32,41.3-50.24,71.73-64.48,3.28-1.54,6.59-3.03,11.8-5.43-20.83-5.11-39.94-6.18-59.24-5.02-53.11,3.2-99.24,22.66-138.07,59.25-2.14,2.01-5.66,2.55-8.54,3.78-.26-3.37-1.72-7.21-.59-10.02,11.52-28.77,32.36-49.33,59.27-63.55,45.45-24.01,92.11-20.23,138.95-4.19,2.87.98,5.71,2.08,8.53,3.12.38-.87.9-1.57.75-1.77-29.85-40.52-66.29-72.26-116.57-84.08-14.54-3.42-29.9-3.27-44.83-5.15-3.25-.41-6.28-2.48-9.42-3.78,2.47-2.66,4.44-6.49,7.5-7.79,44.6-19.01,98.07-8.44,132.58,28.45,16.43,17.56,29.27,38.46,43.15,57.05,1.56-9.29,3.09-20.97,5.54-32.44,7.36-34.46,21.68-65.46,47.17-90.45C294.66,15.62,320.29,2.59,350.81.18c3.05-.24,6.25-.32,9.2.34,1.76.39,4.12,2.15,4.47,3.69.36,1.58-1.06,3.93-2.33,5.41-1.13,1.31-3.07,2.01-4.74,2.77-52.77,23.8-85.82,65.83-108.03,117.59-5.66,13.2-9.69,27.1-14.46,40.68.69.47,1.39.94,2.08,1.41,3.76-3.25,7.45-6.6,11.29-9.75,29.99-24.62,63.48-41.49,102.76-44.04,32.54-2.11,63.12,4.79,90.45,23.46,1.78,1.22,3.95,2.19,5.16,3.85,2.71,3.68,4.92,7.73,7.33,11.63-4.5,0-9.32,1.11-13.44-.13-68.59-20.73-132.66-10.07-193.2,28.99,3.02,0,6.03-.07,9.05.01,47.83,1.27,90.05,15.51,119.7,55.27,8.46,11.34,13.41,25.38,19.25,38.51,1.1,2.48-1.2,6.48-1.94,9.77-2.68-1.67-6.07-2.77-7.95-5.09-35.22-43.43-80.78-69.62-135.01-81.48-2.95-.64-6.02-.72-10.6-1.24,57.22,96.41,85.85,199.68,88.14,312.22,4.04-3.08,6.89-5.1,9.57-7.33,48.53-40.34,91.47-86.22,133-133.55,15.25-17.38,30.25-35.05,46.55-51.4,37.36-37.45,70.17-37.62,106.69.67,28.71,30.09,54.74,62.72,83.33,92.94,33.66,35.57,68.76,69.78,103.32,104.49,3.4,3.42,7.38,6.27,12.25,10.35,10.94-71.77,38.35-134.82,83.88-192.27-10.73-2.36-20.05-5.06-29.56-6.39-33.32-4.64-65.08.74-95.09,16.07-1.1.56-2.17,1.49-3.31,1.59-3.04.26-6.11.17-9.17.21.68-3.07.31-7.26,2.2-9.01,9.66-8.89,18.85-19.07,30.13-25.27,33.2-18.26,66.58-13.35,99.19,3.06,2.18,1.1,4.33,2.28,8.55,4.5-2.01-5.32-3.26-8.91-4.72-12.42-9.64-23.1-23.53-43.2-42.35-59.82-14.51-12.81-31.1-20.79-50.57-22.73-3.19-.32-6.15-2.93-9.21-4.47,2.51-2.7,4.51-6.64,7.6-7.92,23.78-9.78,46.06-6.25,65.92,9.79,26.27,21.22,38.81,50.26,45.21,82.51.39,1.98.72,3.98,1.27,7,6.65-8.77,12.21-16.78,18.44-24.21,30.22-36.03,70.59-48.42,112.62-34.16,5.1,1.73,9.08,6.76,13.57,10.25-5.03,1.22-10.08,3.54-15.1,3.5-46.6-.37-83.13,20.66-115.76,53.07,13.06-.75,24.92-2.41,36.68-1.92,37.32,1.57,69.11,14.74,90.91,46.68,3.6,5.28,6.36,11.3,8.52,17.33.93,2.59-.66,6.08-1.1,9.16-2.7-.94-5.89-1.27-8.02-2.94-6.77-5.32-12.79-11.65-19.74-16.7-29.97-21.77-63.67-33.27-100.59-35.5-1.84-.11-3.7-.15-5.54-.09-.48.02-.93.56-2.11,1.32,4.18,3.34,8.3,6.33,12.09,9.71,28.75,25.64,42.44,56.86,35.09,95.74-.4,2.1-.65,4.48-1.82,6.14-1.6,2.27-4.01,3.96-6.08,5.9-1.6-2.32-4.38-4.52-4.64-6.99-3.32-31.89-16.53-59.72-34.77-85.45-4.57-6.44-10.04-12.25-17.39-21.13Z"/>' +
  '<path d="m355.07,704.91c-70.95,2.33-139.05,16.95-205.53,40.28-3.77,1.32-7.57,3.05-11.47,3.4-2.9.26-5.98-1.39-8.98-2.19,1.35-3.05,1.87-7.58,4.2-8.9,9.36-5.3,19.07-10.1,29.02-14.19,80.85-33.16,165.01-44.28,251.84-37.32,67.69,5.43,132.79,23.37,197.99,40.85,70.15,18.82,140.79,33.76,214.17,30.8,47.5-1.91,93.52-10.89,138.67-25.21,2.35-.74,4.76-2.03,7.08-1.91,2.41.13,5.9,1.06,6.8,2.75.95,1.79.28,5.96-1.24,7.25-4.18,3.53-8.95,6.56-13.89,8.95-44.65,21.59-92.34,29.84-141.43,31.72-69.77,2.67-137.2-11.22-204.36-28.09-55.54-13.94-111.19-27.74-167.35-38.78-31.25-6.14-63.63-6.49-95.51-9.45Z"/>' +
  '<path d="m575.09,468.99c15.04,1.3,27.82,8.93,30.84,24.63,6.33,32.9,29.07,45.83,57.96,53.05,8.96,2.24,17.87,4.66,26.8,7.02,21.36,5.64,40.65,15.4,59.16,27.49,19.78,12.93,40.64,24.18,60.88,36.42,2.8,1.69,4.73,4.84,7.06,7.32-3.47.99-7.51,3.65-10.31,2.69-16.25-5.55-33.62-9.67-47.98-18.53-31.49-19.43-65.1-31.6-101.14-38.73-12.2-2.42-24.12-7.4-35.46-12.73-17.88-8.42-29.6-22.7-34.91-41.97-.82-2.96-1.83-5.89-2.94-8.75-3.57-9.21-8.64-12.15-18.05-8.68-8.02,2.95-15.6,7.21-23.11,11.38-25.82,14.35-50.74,30.61-77.49,42.88-21.88,10.03-45.85,15.58-69.02,22.69-4.59,1.41-9.79,1.27-14.68,1.12-2.05-.06-4.04-2-6.06-3.09,1.32-2.17,2.48-4.48,4.05-6.46.67-.84,2.16-1.1,3.34-1.46,47.06-14.47,88.45-39.97,129.43-66.34,12.92-8.32,26.23-16.13,39.87-23.18,6.65-3.44,14.48-4.59,21.77-6.78Z"/>' +
  '<path d="m640.65,813.72c30.84,1.96,60.19,8.98,89.47,16.55,35.37,9.15,71.26,14.35,107.88,13.68,1.54-.03,3.25-.37,4.58.18,2.06.84,3.86,2.32,5.77,3.53-1.54,1.98-2.72,5.15-4.67,5.73-7.95,2.34-16.05,4.48-24.24,5.6-34.46,4.73-68.36.54-101.58-8.57-41.5-11.38-83.11-20.81-126.63-17.35-2.6.21-5.43-2.51-8.15-3.87,2.27-2.17,4.26-5.74,6.87-6.28,16.82-3.44,33.78-6.22,50.69-9.21Z"/>'

export const LOGO_ASPECT = LOGO_VIEWBOX.w / LOGO_VIEWBOX.h
export function logoDataUrl(fill) {
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${LOGO_VIEWBOX.w} ${LOGO_VIEWBOX.h}" fill="${fill}">` +
    LOGO_PATHS +
    '</svg>'
  return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg)
}

// Stamp the Palma mark in the bottom-left corner — used on exports only. Brand
// rule: the logo is never recoloured/skewed/shadowed, so we use the sanctioned
// light-mode ink and a gentle overall opacity for a quiet mark.
async function drawWatermark(ctx, cw, ch, theme = 'light') {
  const img = await loadImage(logoDataUrl(theme === 'dark' ? '#f4f4f4' : '#0a0a0a'))
  if (!img) return
  const h = Math.max(16, Math.round(Math.min(cw, ch) * 0.05))
  const w = Math.round(h * (LOGO_VIEWBOX.w / LOGO_VIEWBOX.h))
  const margin = Math.round(h * 0.9)
  ctx.save()
  ctx.globalAlpha = 0.72
  ctx.drawImage(img, margin, ch - margin - h, w, h)
  ctx.restore()
}

// Render the board onto an offscreen canvas. Images are always drawn; with
// includeText, notes, labels, swatches and clips are drawn too.
// With watermark, the Palma logo is stamped in the bottom-left corner.
// Returns a data URL, or null if there's nothing drawable / the canvas tainted.
export async function renderBoard(
  items = [],
  {
    max = MAX,
    mime = 'image/jpeg',
    quality = 0.72,
    maxScale = 1,
    includeText = false,
    watermark = false,
    edges = [],
    theme = 'light',
    transparent = false,
    frames = false,
    allItems = items,
  } = {}
) {
  const pal = THEME[theme] || THEME.light
  // Exports read the session slice, which only catches up with load-time
  // migrations (comments → notes, new note tints) on the next autosave.
  items = migrateItems(items)
  allItems = migrateItems(allItems)
  const drawable = items
    .filter(
      (it) =>
        (it.type === 'image' && it.src && !it.missing) ||
        (includeText && it.type === 'video' && !it.missing) ||
        (includeText && it.type === 'swatch' && it.color) ||
        (includeText &&
          (it.type === 'note' || it.type === 'label') &&
          String(it.content || '').trim())
    )
    .sort((a, b) => (a.zIndex || 0) - (b.zIndex || 0))
  if (drawable.length === 0) return null

  // bounding box of all drawable items, in world coords
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const it of drawable) {
    minX = Math.min(minX, it.x)
    minY = Math.min(minY, it.y)
    maxX = Math.max(maxX, it.x + it.width)
    // A swatch's hex hangs below its circle.
    maxY = Math.max(maxY, it.y + it.height + (it.type === 'swatch' ? Math.max(0, it.width * 1.4 - it.height) : 0))
  }
  // Frames grow the box by their padding, plus the title chip above.
  const boxes = frames ? frameBoxes(drawable, allItems) : []
  for (const f of boxes) {
    minX = Math.min(minX, f.minX - FRAME_PAD)
    minY = Math.min(minY, f.minY - FRAME_PAD - FRAME_TITLE)
    maxX = Math.max(maxX, f.maxX + FRAME_PAD)
    maxY = Math.max(maxY, f.maxY + FRAME_PAD)
  }
  const pad = 24
  const bw = maxX - minX + pad * 2
  const bh = maxY - minY + pad * 2

  let scale = Math.min(max / bw, max / bh, maxScale)
  let cw = Math.max(1, Math.round(bw * scale))
  let ch = Math.max(1, Math.round(bh * scale))

  // Guard against Chromium's hard canvas limits (~16384px per side and a total
  // area cap). Past them the canvas silently yields a blank image, so scale back
  // to fit while keeping the aspect ratio.
  const over = Math.max(Math.max(cw, ch) / MAX_EDGE, Math.sqrt((cw * ch) / MAX_AREA), 1)
  if (over > 1) {
    scale /= over
    cw = Math.max(1, Math.round(bw * scale))
    ch = Math.max(1, Math.round(bh * scale))
  }

  const canvas = document.createElement('canvas')
  canvas.width = cw
  canvas.height = ch
  const ctx = canvas.getContext('2d')
  if (!transparent) {
    ctx.fillStyle = pal.bg
    ctx.fillRect(0, 0, cw, ch)
  }

  // Make sure the UI font is ready before drawing any text.
  if (includeText && document.fonts?.ready) {
    try {
      await document.fonts.ready
    } catch {
      /* fall back to system sans */
    }
  }

  // Everything below draws in canvas coordinates: one transform maps the
  // board onto the export, so the chrome keeps the board's proportions.
  ctx.save()
  ctx.translate((pad - minX) * scale, (pad - minY) * scale)
  ctx.scale(scale, scale)

  for (const f of boxes) drawFrame(ctx, f, theme)

  // Connectors sit under the cards, as on the board (the SVG layer is painted
  // behind the items). Only edges between items that actually rendered —
  // otherwise a link to a non-drawn endpoint (an empty note, a missing image)
  // leaves a line dangling to nothing.
  drawEdges(ctx, edges, drawable, theme)

  let drawnImages = 0
  for (const it of drawable) {
    const { x, y, width: w, height: h } = it
    if (it.type === 'image') {
      const img = await loadImage(it.src)
      if (!img) continue
      try {
        ctx.save()
        roundRect(ctx, x, y, w, h, 6)
        ctx.clip()
        drawItemImage(ctx, img, it, x, y, w, h)
        ctx.restore()
        drawnImages += 1
      } catch {
        ctx.restore()
        /* tainted (cross-origin) image — skip it */
      }
    } else if (it.type === 'video') {
      const img = it.poster ? await loadImage(it.poster) : null
      ctx.save()
      roundRect(ctx, x, y, w, h, 6)
      ctx.clip()
      try {
        drawVideo(ctx, img, it, x, y, w, h)
      } catch {
        drawVideo(ctx, null, it, x, y, w, h)
      }
      ctx.restore()
    } else if (it.type === 'label') {
      drawLabel(ctx, it, x, y, 1, theme)
    } else if (it.type === 'swatch') {
      drawSwatch(ctx, it, theme)
    } else {
      drawTextCard(ctx, it, x, y, w, h, 1, theme)
    }
  }
  ctx.restore()

  if (watermark) await drawWatermark(ctx, cw, ch, theme)

  // A missing/offline source must not replace a project's last good cover with
  // an apparently empty thumbnail during a background refresh.
  if (transparent && drawnImages === 0) return null

  try {
    return canvas.toDataURL(mime, quality)
  } catch {
    return null // canvas tainted by a cross-origin draw
  }
}

// One alpha miniature serves both themes. The card supplies the paper colour,
// while image pixels remain untouched. WebP keeps this smaller than storing a
// separate light and dark JPEG in the already size-sensitive project index.
export const captureBoard = (items = []) =>
  renderBoard(items, { max: MAX, mime: 'image/webp', quality: 0.76, transparent: true })

// Lossless PNG for "Export board" — the board as it looks: frames, labels,
// notes, swatches, clips (poster frame) and the links between them. `scale`
// (1 or 2) is the resolution multiplier: 2× yields a crisper, larger file; 1×
// keeps it small. Detail is still bounded by each source image's native pixels.
export const exportBoardImage = (items = [], edges = [], scale = 2, { theme = 'light' } = {}) =>
  renderBoard(items, {
    max: scale >= 2 ? 5000 : 2500,
    mime: 'image/png',
    maxScale: scale,
    includeText: true,
    watermark: true,
    frames: true,
    edges,
    theme,
  })

// Wrap JPEG renders into a PDF, one page per image, each page sized exactly to
// its image. JPEG (not PNG) keeps the file an order of magnitude smaller — a
// board PDF should be a few MB, not 40+. Returns a data: URI, or null.
async function jpegsToPdf(jpegs) {
  const pages = []
  for (const jpeg of jpegs) {
    if (!jpeg) continue
    const img = await loadImage(jpeg)
    if (img) pages.push({ jpeg, w: img.naturalWidth || 1, h: img.naturalHeight || 1 })
  }
  if (!pages.length) return null
  const { jsPDF } = await import('jspdf') // lazy — only when exporting a PDF
  const orient = (p) => (p.w >= p.h ? 'landscape' : 'portrait')
  const pdf = new jsPDF({ orientation: orient(pages[0]), unit: 'px', format: [pages[0].w, pages[0].h] })
  pages.forEach((p, i) => {
    if (i) pdf.addPage([p.w, p.h], orient(p))
    pdf.addImage(p.jpeg, 'JPEG', 0, 0, p.w, p.h)
  })
  return pdf.output('datauristring')
}

const jpegOpts = (scale, theme, edges) => ({
  max: scale >= 2 ? 6000 : 3000,
  mime: 'image/jpeg',
  quality: 0.9,
  maxScale: scale,
  includeText: true,
  watermark: true,
  frames: true,
  edges,
  theme,
})

// PDF of the whole board on one page.
export async function boardToPdfDataUri(items = [], edges = [], scale = 2, { theme = 'light' } = {}) {
  return jpegsToPdf([await renderBoard(items, jpegOpts(scale, theme, edges))])
}

// The members of the given frames (plus the links between them), ready for
// renderBoard. One frame → just that frame; several → those frames where they
// sit on the board, everything else left out.
export function frameMembers(items = [], edges = [], frameIds = []) {
  const ids = new Set(frameIds)
  const members = items.filter((it) => it.groupId && ids.has(it.groupId))
  const inSet = new Set(members.map((it) => it.id))
  return { items: members, edges: edges.filter((e) => inSet.has(e.from) && inSet.has(e.to)) }
}

// Frames as a PNG: the chosen frames drawn as they look on the board.
export function exportFramesImage(items = [], edges = [], frameIds = [], scale = 2, { theme = 'light' } = {}) {
  const sub = frameMembers(items, edges, frameIds)
  return renderBoard(sub.items, {
    max: scale >= 2 ? 5000 : 2500,
    mime: 'image/png',
    maxScale: scale,
    includeText: true,
    watermark: true,
    frames: true,
    edges: sub.edges,
    theme,
    allItems: items,
  })
}

// Frames as a PDF: one page per frame, each the frame as it looks on the board.
export async function framesToPdfDataUri(items = [], edges = [], frameIds = [], scale = 2, { theme = 'light' } = {}) {
  const jpegs = []
  for (const id of frameIds) {
    const sub = frameMembers(items, edges, [id])
    jpegs.push(await renderBoard(sub.items, { ...jpegOpts(scale, theme, sub.edges), allItems: items }))
  }
  return jpegsToPdf(jpegs)
}
