// Generates Palma-User-Guide.pdf at the repo root.
// Run: node scripts/generate-user-guide.cjs
//
// Standalone (no Electron/browser) — uses jsPDF's Node build directly, with
// DM Serif Display / Inter / JetBrains Mono embedded as real vector fonts
// (converted once from the @fontsource woff files into scripts/fonts/*.ttf
// via fonttools, since jsPDF's addFont needs ttf, not woff).
const fs = require('fs')
const path = require('path')
const sharp = require('sharp')
const { jsPDF } = require('jspdf/dist/jspdf.node.js')

const ROOT = path.join(__dirname, '..')
const FONT_DIR = path.join(__dirname, 'fonts')
const OUT_PATH = path.join(ROOT, 'Palma-User-Guide.pdf')

const VERSION = require(path.join(ROOT, 'package.json')).version
const GENERATED = new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' })

// ---------------------------------------------------------------- palette --
const PAPER = [250, 250, 248]
const INK = 10
const INK_SOFT = 120
const INK_FAINT = 165
const RULE = 205
const CARD_BG = [242, 242, 239]

// ------------------------------------------------------------------ setup --
const pdf = new jsPDF({ unit: 'pt', format: 'a4', orientation: 'portrait' })
const W = pdf.internal.pageSize.getWidth()
const H = pdf.internal.pageSize.getHeight()
const M = 54

function loadFont(file, name, style) {
  const b64 = fs.readFileSync(path.join(FONT_DIR, file)).toString('base64')
  pdf.addFileToVFS(file, b64)
  pdf.addFont(file, name, style)
}
loadFont('DMSerifDisplay-Regular.ttf', 'DMSerif', 'normal')
loadFont('DMSerifDisplay-Italic.ttf', 'DMSerif', 'italic')
loadFont('Inter-Regular.ttf', 'Inter', 'normal')
loadFont('Inter-Bold.ttf', 'Inter', 'bold')
loadFont('Inter-Italic.ttf', 'Inter', 'italic')
loadFont('JetBrainsMono-Regular.ttf', 'Mono', 'normal')

// -------------------------------------------------------------------- logo --
const LOGO_VIEWBOX = { w: 1072.85, h: 860.96 }
const LOGO_PATHS = [
  'm917.93,344.39c-13.59,25.56-27.04,48.06-37.83,71.78-18.23,40.07-30.34,82.03-31.41,126.49-.09,3.69,1.44,8.93,4.11,10.95,56.42,42.71,117.73,75.42,187.73,89.82,6.94,1.43,13.96,2.45,20.97,3.52,6.3.97,12.04,3.01,11.19,10.68-.82,7.38-6.78,9.4-13.08,8.54-16.16-2.2-32.52-3.82-48.3-7.72-65.49-16.19-122.75-48.97-176.08-89.28-61.55-46.53-114.73-101.8-166.07-159.02-19.14-21.34-38.64-42.35-58.21-63.3-5.24-5.61-11.02-10.82-17.08-15.54-15.98-12.46-31.59-13.06-47.21.02-13.18,11.03-25.11,23.63-37.01,36.09-34.47,36.12-67.42,73.79-103.19,108.56-94.39,91.78-202.52,161.76-329.23,200.83-14.11,4.35-28.66,7.3-43.08,10.58-6.47,1.47-13.03.96-14.66-7.03-1.6-7.86,3.92-10.66,10.58-12.28,95.8-23.27,181.65-67.43,260.95-125.07,3.44-2.5,5.71-8.53,6.05-13.09,4.55-61.5-3.13-121.82-18.43-181.33-12.16-47.32-29.5-92.71-51.31-136.4-1.36-2.72-2.89-5.37-4.65-8.63-21.96,12.19-39.52,28.83-54.74,47.99-25.76,32.42-43.14,68.7-49.66,109.92-.46,2.92-3.83,5.38-5.85,8.06-1.88-2.52-4.76-4.78-5.48-7.6-8.93-35.2-1.13-67.86,16.37-98.59,16.7-29.32,41.3-50.24,71.73-64.48,3.28-1.54,6.59-3.03,11.8-5.43-20.83-5.11-39.94-6.18-59.24-5.02-53.11,3.2-99.24,22.66-138.07,59.25-2.14,2.01-5.66,2.55-8.54,3.78-.26-3.37-1.72-7.21-.59-10.02,11.52-28.77,32.36-49.33,59.27-63.55,45.45-24.01,92.11-20.23,138.95-4.19,2.87.98,5.71,2.08,8.53,3.12.38-.87.9-1.57.75-1.77-29.85-40.52-66.29-72.26-116.57-84.08-14.54-3.42-29.9-3.27-44.83-5.15-3.25-.41-6.28-2.48-9.42-3.78,2.47-2.66,4.44-6.49,7.5-7.79,44.6-19.01,98.07-8.44,132.58,28.45,16.43,17.56,29.27,38.46,43.15,57.05,1.56-9.29,3.09-20.97,5.54-32.44,7.36-34.46,21.68-65.46,47.17-90.45C294.66,15.62,320.29,2.59,350.81.18c3.05-.24,6.25-.32,9.2.34,1.76.39,4.12,2.15,4.47,3.69.36,1.58-1.06,3.93-2.33,5.41-1.13,1.31-3.07,2.01-4.74,2.77-52.77,23.8-85.82,65.83-108.03,117.59-5.66,13.2-9.69,27.1-14.46,40.68.69.47,1.39.94,2.08,1.41,3.76-3.25,7.45-6.6,11.29-9.75,29.99-24.62,63.48-41.49,102.76-44.04,32.54-2.11,63.12,4.79,90.45,23.46,1.78,1.22,3.95,2.19,5.16,3.85,2.71,3.68,4.92,7.73,7.33,11.63-4.5,0-9.32,1.11-13.44-.13-68.59-20.73-132.66-10.07-193.2,28.99,3.02,0,6.03-.07,9.05.01,47.83,1.27,90.05,15.51,119.7,55.27,8.46,11.34,13.41,25.38,19.25,38.51,1.1,2.48-1.2,6.48-1.94,9.77-2.68-1.67-6.07-2.77-7.95-5.09-35.22-43.43-80.78-69.62-135.01-81.48-2.95-.64-6.02-.72-10.6-1.24,57.22,96.41,85.85,199.68,88.14,312.22,4.04-3.08,6.89-5.1,9.57-7.33,48.53-40.34,91.47-86.22,133-133.55,15.25-17.38,30.25-35.05,46.55-51.4,37.36-37.45,70.17-37.62,106.69.67,28.71,30.09,54.74,62.72,83.33,92.94,33.66,35.57,68.76,69.78,103.32,104.49,3.4,3.42,7.38,6.27,12.25,10.35,10.94-71.77,38.35-134.82,83.88-192.27-10.73-2.36-20.05-5.06-29.56-6.39-33.32-4.64-65.08.74-95.09,16.07-1.1.56-2.17,1.49-3.31,1.59-3.04.26-6.11.17-9.17.21.68-3.07.31-7.26,2.2-9.01,9.66-8.89,18.85-19.07,30.13-25.27,33.2-18.26,66.58-13.35,99.19,3.06,2.18,1.1,4.33,2.28,8.55,4.5-2.01-5.32-3.26-8.91-4.72-12.42-9.64-23.1-23.53-43.2-42.35-59.82-14.51-12.81-31.1-20.79-50.57-22.73-3.19-.32-6.15-2.93-9.21-4.47,2.51-2.7,4.51-6.64,7.6-7.92,23.78-9.78,46.06-6.25,65.92,9.79,26.27,21.22,38.81,50.26,45.21,82.51.39,1.98.72,3.98,1.27,7,6.65-8.77,12.21-16.78,18.44-24.21,30.22-36.03,70.59-48.42,112.62-34.16,5.1,1.73,9.08,6.76,13.57,10.25-5.03,1.22-10.08,3.54-15.1,3.5-46.6-.37-83.13,20.66-115.76,53.07,13.06-.75,24.92-2.41,36.68-1.92,37.32,1.57,69.11,14.74,90.91,46.68,3.6,5.28,6.36,11.3,8.52,17.33.93,2.59-.66,6.08-1.1,9.16-2.7-.94-5.89-1.27-8.02-2.94-6.77-5.32-12.79-11.65-19.74-16.7-29.97-21.77-63.67-33.27-100.59-35.5-1.84-.11-3.7-.15-5.54-.09-.48.02-.93.56-2.11,1.32,4.18,3.34,8.3,6.33,12.09,9.71,28.75,25.64,42.44,56.86,35.09,95.74-.4,2.1-.65,4.48-1.82,6.14-1.6,2.27-4.01,3.96-6.08,5.9-1.6-2.32-4.38-4.52-4.64-6.99-3.32-31.89-16.53-59.72-34.77-85.45-4.57-6.44-10.04-12.25-17.39-21.13Z',
  'm355.07,704.91c-70.95,2.33-139.05,16.95-205.53,40.28-3.77,1.32-7.57,3.05-11.47,3.4-2.9.26-5.98-1.39-8.98-2.19,1.35-3.05,1.87-7.58,4.2-8.9,9.36-5.3,19.07-10.1,29.02-14.19,80.85-33.16,165.01-44.28,251.84-37.32,67.69,5.43,132.79,23.37,197.99,40.85,70.15,18.82,140.79,33.76,214.17,30.8,47.5-1.91,93.52-10.89,138.67-25.21,2.35-.74,4.76-2.03,7.08-1.91,2.41.13,5.9,1.06,6.8,2.75.95,1.79.28,5.96-1.24,7.25-4.18,3.53-8.95,6.56-13.89,8.95-44.65,21.59-92.34,29.84-141.43,31.72-69.77,2.67-137.2-11.22-204.36-28.09-55.54-13.94-111.19-27.74-167.35-38.78-31.25-6.14-63.63-6.49-95.51-9.45Z',
  'm575.09,468.99c15.04,1.3,27.82,8.93,30.84,24.63,6.33,32.9,29.07,45.83,57.96,53.05,8.96,2.24,17.87,4.66,26.8,7.02,21.36,5.64,40.65,15.4,59.16,27.49,19.78,12.93,40.64,24.18,60.88,36.42,2.8,1.69,4.73,4.84,7.06,7.32-3.47.99-7.51,3.65-10.31,2.69-16.25-5.55-33.62-9.67-47.98-18.53-31.49-19.43-65.1-31.6-101.14-38.73-12.2-2.42-24.12-7.4-35.46-12.73-17.88-8.42-29.6-22.7-34.91-41.97-.82-2.96-1.83-5.89-2.94-8.75-3.57-9.21-8.64-12.15-18.05-8.68-8.02,2.95-15.6,7.21-23.11,11.38-25.82,14.35-50.74,30.61-77.49,42.88-21.88,10.03-45.85,15.58-69.02,22.69-4.59,1.41-9.79,1.27-14.68,1.12-2.05-.06-4.04-2-6.06-3.09,1.32-2.17,2.48-4.48,4.05-6.46.67-.84,2.16-1.1,3.34-1.46,47.06-14.47,88.45-39.97,129.43-66.34,12.92-8.32,26.23-16.13,39.87-23.18,6.65-3.44,14.48-4.59,21.77-6.78Z',
  'm640.65,813.72c30.84,1.96,60.19,8.98,89.47,16.55,35.37,9.15,71.26,14.35,107.88,13.68,1.54-.03,3.25-.37,4.58.18,2.06.84,3.86,2.32,5.77,3.53-1.54,1.98-2.72,5.15-4.67,5.73-7.95,2.34-16.05,4.48-24.24,5.6-34.46,4.73-68.36.54-101.58-8.57-41.5-11.38-83.11-20.81-126.63-17.35-2.6.21-5.43-2.51-8.15-3.87,2.27-2.17,4.26-5.74,6.87-6.28,16.82-3.44,33.78-6.22,50.69-9.21Z',
].map((d) => `<path d="${d}"/>`).join('')
const LOGO_ASPECT = LOGO_VIEWBOX.w / LOGO_VIEWBOX.h

async function logoPng(fillHex, hPx) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${LOGO_VIEWBOX.w} ${LOGO_VIEWBOX.h}" fill="${fillHex}">${LOGO_PATHS}</svg>`
  const wPx = Math.max(1, Math.round(hPx * LOGO_ASPECT))
  const buf = await sharp(Buffer.from(svg)).resize(wPx, Math.round(hPx)).png().toBuffer()
  return { dataUrl: `data:image/png;base64,${buf.toString('base64')}`, w: wPx, h: Math.round(hPx) }
}

// --------------------------------------------------------------- chrome ----
let logoDark
let pageNum = 2 // cover (unnumbered) + Contents (02) already used

function paper() {
  pdf.setFillColor(...PAPER)
  pdf.rect(0, 0, W, H, 'F')
}

function eyebrow(text, num) {
  pdf.setFont('Inter', 'bold')
  pdf.setFontSize(8.5)
  pdf.setTextColor(INK)
  pdf.text(text.toUpperCase(), M, M + 2, { charSpace: 1.6 })
  if (num != null) {
    pdf.text(String(num).padStart(2, '0'), W - M, M + 2, { align: 'right' })
  }
  pdf.setDrawColor(RULE)
  pdf.setLineWidth(0.5)
  pdf.line(M, M + 12, W - M, M + 12)
}

function footer(caption) {
  pdf.setFont('Inter', 'normal')
  pdf.setFontSize(8.5)
  pdf.setTextColor(INK_FAINT)
  pdf.text(caption || '', M, H - M + 8)
  const logoH = 13
  const logoW = logoH * LOGO_ASPECT
  pdf.addImage(logoDark, 'PNG', W - M - logoW, H - M - logoH + 5, logoW, logoH)
}

function newPage(label, caption) {
  pdf.addPage()
  paper()
  pageNum += 1
  eyebrow(label, pageNum)
  footer(caption)
}

// ------------------------------------------------------------ text runs ----
// Minimal inline markup: **bold**, `code` (monospace pill), _italic_.
function tokenizeRuns(str) {
  const runs = []
  const re = /\*\*(.+?)\*\*|`(.+?)`|_(.+?)_/g
  let last = 0, m
  while ((m = re.exec(str))) {
    if (m.index > last) runs.push({ text: str.slice(last, m.index), style: 'normal' })
    if (m[1] != null) runs.push({ text: m[1], style: 'bold' })
    else if (m[2] != null) runs.push({ text: m[2], style: 'code' })
    else if (m[3] != null) runs.push({ text: m[3], style: 'italic' })
    last = re.lastIndex
  }
  if (last < str.length) runs.push({ text: str.slice(last), style: 'normal' })
  return runs
}

function styleFont(style) {
  if (style === 'bold') return ['Inter', 'bold']
  if (style === 'italic') return ['Inter', 'italic']
  if (style === 'code') return ['Mono', 'normal']
  return ['Inter', 'normal']
}

// Word-wraps a run-annotated paragraph to `maxWidth`, drawing it at (x, y),
// returning the y just below the last line. Code spans get a soft pill.
function richParagraph(str, x, y, maxWidth, { size = 10.5, lineHeight = 16, color = INK } = {}) {
  const runs = tokenizeRuns(str)
  const words = []
  for (const run of runs) {
    const parts = run.text.split(/(\s+)/).filter((p) => p.length)
    for (const p of parts) words.push({ text: p, style: run.style, isSpace: /^\s+$/.test(p) })
  }
  const [spF, spS] = styleFont('normal')
  pdf.setFont(spF, spS); pdf.setFontSize(size)
  const spaceW = pdf.getTextWidth(' ')

  let lines = [[]]
  let lineW = 0
  for (const w of words) {
    if (w.isSpace) {
      if (lineW > 0) { lines[lines.length - 1].push(w); lineW += spaceW }
      continue
    }
    const [f, s] = styleFont(w.style)
    pdf.setFont(f, s); pdf.setFontSize(w.style === 'code' ? size - 1 : size)
    const ww = pdf.getTextWidth(w.text) + (w.style === 'code' ? 8 : 0)
    if (lineW + ww > maxWidth && lineW > 0) {
      while (lines[lines.length - 1].length && lines[lines.length - 1][lines[lines.length - 1].length - 1].isSpace) {
        lines[lines.length - 1].pop()
      }
      lines.push([])
      lineW = 0
    }
    lines[lines.length - 1].push({ ...w, width: ww })
    lineW += ww
  }

  let cy = y
  for (const line of lines) {
    let cx = x
    for (const w of line) {
      if (w.isSpace) { cx += spaceW; continue }
      const [f, s] = styleFont(w.style)
      const fsz = w.style === 'code' ? size - 1 : size
      pdf.setFont(f, s); pdf.setFontSize(fsz)
      if (w.style === 'code') {
        pdf.setFillColor(...CARD_BG)
        pdf.roundedRect(cx, cy - fsz + 1, w.width, fsz + 4, 2, 2, 'F')
        pdf.setTextColor(70)
        pdf.text(w.text, cx + 4, cy + 2)
      } else {
        pdf.setTextColor(color)
        pdf.text(w.text, cx, cy + 2)
      }
      cx += w.width
    }
    cy += lineHeight
  }
  return cy
}

function heading(text, y) {
  pdf.setFont('DMSerif', 'normal')
  pdf.setFontSize(27)
  pdf.setTextColor(INK)
  pdf.text(text, M, y)
  return y
}

function dek(text, y, maxWidth) {
  pdf.setFont('DMSerif', 'italic')
  pdf.setFontSize(14.5)
  pdf.setTextColor(40)
  const lines = pdf.splitTextToSize(text, maxWidth)
  pdf.text(lines, M, y)
  return y + lines.length * 20
}

function subhead(text, y) {
  pdf.setFont('Inter', 'bold')
  pdf.setFontSize(12)
  pdf.setTextColor(INK)
  pdf.text(text, M, y)
  return y + 18
}

function bulletList(items, x, y, maxWidth, { lineHeight = 15, gap = 8 } = {}) {
  let cy = y
  for (const item of items) {
    pdf.setFont('Inter', 'normal'); pdf.setFontSize(10.5); pdf.setTextColor(INK)
    pdf.text('•', x, cy + 2)
    cy = richParagraph(item, x + 13, cy, maxWidth - 13, { lineHeight })
    cy += gap
  }
  return cy
}

function calloutBox(title, body, x, y, w) {
  pdf.setFont('Inter', 'normal'); pdf.setFontSize(10)
  const bodyLines = pdf.splitTextToSize(`${title} ${body}`, w - 32)
  const h = bodyLines.length * 15 + 26
  pdf.setFillColor(...CARD_BG)
  pdf.roundedRect(x, y, w, h, 3, 3, 'F')
  pdf.setFillColor(INK)
  pdf.rect(x, y, 2.5, h, 'F')
  richParagraph(`**${title}** ${body}`, x + 16, y + 20, w - 32, { lineHeight: 15 })
  return y + h
}

function hr(y) {
  pdf.setDrawColor(RULE); pdf.setLineWidth(0.75)
  pdf.line(M, y, W - M, y)
}

// -------------------------------------------------------------- keys ui ----
function keyPill(text, x, y) {
  pdf.setFont('Mono', 'normal'); pdf.setFontSize(9)
  const tw = pdf.getTextWidth(text)
  const w = tw + 12, h = 15
  pdf.setDrawColor(RULE); pdf.setLineWidth(0.75); pdf.setFillColor(255, 255, 255)
  pdf.roundedRect(x, y - 11, w, h, 3, 3, 'FD')
  pdf.setTextColor(50)
  pdf.text(text, x + 6, y)
  return w
}

function keyCombo(comboStr, x, y) {
  const parts = comboStr.split(' · ')
  let cx = x
  for (let i = 0; i < parts.length; i++) {
    cx += keyPill(parts[i], cx, y)
    if (i < parts.length - 1) {
      pdf.setFont('Inter', 'normal'); pdf.setFontSize(9.5); pdf.setTextColor(INK_SOFT)
      pdf.text('·', cx + 5, y)
      cx += 14
    }
  }
}

// ==================================================================== =====
// Build the document
// ==================================================================== =====
async function build() {
  logoDark = (await logoPng('#0a0a0a', 200)).dataUrl

  // ---------------------------------------------------------------- cover --
  paper()
  const lg = await logoPng('#0a0a0a', 22)
  pdf.addImage(lg.dataUrl, 'PNG', M, M + 6, lg.w, lg.h)

  pdf.setFont('Inter', 'bold'); pdf.setFontSize(9); pdf.setTextColor(INK)
  pdf.text('USER GUIDE', M, H * 0.62, { charSpace: 2 })

  pdf.setFont('DMSerif', 'normal'); pdf.setFontSize(64); pdf.setTextColor(INK)
  pdf.text('Palma', M, H * 0.62 + 56)

  pdf.setFont('DMSerif', 'italic'); pdf.setFontSize(15); pdf.setTextColor(40)
  const sub = pdf.splitTextToSize(
    'A local-first creative suite for gathering, arranging and framing visual references — from first inbox drop to a client-ready brief.',
    W - 2 * M - 60
  )
  pdf.text(sub, M, H * 0.62 + 90)

  const ruleY = H * 0.62 + 90 + sub.length * 20 + 14
  pdf.setDrawColor(INK); pdf.setLineWidth(1)
  pdf.line(M, ruleY, M + 64, ruleY)

  pdf.setFont('Inter', 'normal'); pdf.setFontSize(10); pdf.setTextColor(INK_SOFT)
  pdf.text(`Version ${VERSION}  ·  Guide generated ${GENERATED}`, M, ruleY + 26)

  footer('Palma — User Guide')

  // -------------------------------------------------------------- contents --
  // The page is made now and filled in at the end, from the sections as they
  // were actually laid out, so its page numbers can never drift.
  pdf.addPage(); paper()
  eyebrow('Contents', 2)
  heading("What's inside", M + 60)
  footer('Contents')
  const toc = []
  const section = (num, label, caption, tocTitle) => {
    newPage(`${num} — ${label}`, caption)
    toc.push([num, tocTitle || caption, String(pageNum).padStart(2, '0')])
  }

  const CW = W - 2 * M
  const P = (text, yy, opts = {}) => richParagraph(text, M, yy, CW, { lineHeight: 16, ...opts })

  // ------------------------------------------------------------ 01 intro ----
  section('01', 'Introduction', 'What is Palma')
  let y = heading('What is Palma', M + 60)
  y = dek("Palma is a quiet place to collect what you find, arrange what matters, and hand off what's ready — without the board struggling to look like software.", y + 26, CW)
  y += 14
  y = P("Most reference tools try to impress you. Palma tries to get out of the way. The app is plain and paper-like: a flat near-white board, ink-dark text and monochrome tools. Colour is kept for the things that are actually yours — your pictures, the frames you draw around them, your notes and the swatches you save.", y)
  y += 12
  y = P('Every project has three tabs along the top:', y)
  y += 10
  y = bulletList([
    '**Board** — an infinite canvas. Drop anything here: images, videos, GIFs, screenshots, links. Then frame the strongest references into named directions, label them, link them, and pull their colours out as a palette.',
    '**Storyboard** — when order matters, references become a numbered sequence of shots with action, camera and timing.',
    '**Notes** — a ruled page per project, for the thinking that does not belong on the board.',
  ], M, y, CW)
  y += 4
  y = P("Everything lives inside a **project** — a self-contained folder on disk. Projects don't talk to each other except when you explicitly copy something between them, so a client's work never bleeds into another's.", y)
  y += 16
  calloutBox('Local-first, by design.', 'Palma writes your work straight to a project folder on your machine as you go — not to a server. Open the folder in Explorer/Finder any time; the assets are real files, not opaque app data.', M, y, CW)

  // ---------------------------------------------------------- 02 projects ----
  section('02', 'Getting started', 'Projects & the Dashboard')
  y = heading('Projects & the Dashboard', M + 60)
  y += 26
  y = P("The Dashboard is where every project lives as a card — a snapshot of its board, a name, and a last-opened date. It's the front door of the app.", y)
  y += 16

  y = subhead('Creating a project', y)
  y = P('Click **New project** in the sidebar (or on the Dashboard). Give it a name and, on desktop, a folder — Palma scaffolds an `assets/` folder inside it and writes a `palma.json` session file that holds the project\'s structure. That file is the single source of truth for everything you build.', y)
  y += 18

  y = subhead('The sidebar', y)
  y = P('The sidebar stays beside you inside a project too. Under **All projects** it lists every project, newest first, so switching between two boards is one click. Its foot holds the tips and the light/dark switch, and it collapses to a narrow strip when you want the room.', y)
  y += 18

  y = subhead('Recolouring a project', y)
  y = P("Open a project card's `…` menu to pick a colour swatch. That colour becomes the project's chip in the sidebar — the dashboard card itself always shows a real snapshot of the board, never a flat colour, so you can recognise a project at a glance.", y)
  y += 14
  const swatches = ['#17171a', '#a9772e', '#a2512f', '#93304f', '#6a3f8f', '#3d5a78']
  const swW = 58, swH = 58, swGap = 12
  swatches.forEach((hex, i) => {
    const r = parseInt(hex.slice(1, 3), 16), g = parseInt(hex.slice(3, 5), 16), b = parseInt(hex.slice(5, 7), 16)
    pdf.setFillColor(r, g, b)
    pdf.roundedRect(M + i * (swW + swGap), y, swW, swH, 5, 5, 'F')
  })
  y += swH + 22

  y = subhead('The Inbox project', y)
  P('Palma keeps one special project called **Inbox** as a landing zone. Once the **Palma Clipper** browser extension ships _(coming soon)_, images you save while no project is open will land here; open any project first and the clip goes straight to that project\'s board instead.', y)

  // ------------------------------------------------------------- 03 board ----
  section('03', 'The Board', 'The Board')
  y = heading('The Board', M + 60)
  y = dek('An infinite, flat canvas — the creative inbox. Messy on purpose.', y + 26, CW)
  y += 14
  y = P("Everything starts here. There's no \"wrong\" way to use the board — drop things in, move them around, frame what belongs together, and don't worry about tidiness until you actually need it.", y)
  y += 16

  y = subhead('The tool dock', y)
  y = P("The board's tools float in a dock along its bottom edge: **Select** (`V`) and **Pan** (`H`), then **Label**, **Note**, the **Eyedropper** (`I`) and **Import**, then **Tidy** — a labelled chip that packs the board into neat rows in one click, with a single-step undo. **Export** sits at the end of the dock.", y)
  y += 18

  y = subhead('Getting things onto the board', y)
  y = bulletList([
    '**Drag & drop** — images, videos or GIFs from your file manager or a browser window.',
    '**Paste** — a copied screenshot, an image from another app, a URL, or plain text. Images become image cards, a direct image link becomes an image, anything else becomes a note.',
    '**Import** in the dock opens a file picker for photos and videos.',
    '**The Palma Clipper** _(coming soon)_ — right-click any image on the web and save it straight to the open project (see section 12).',
  ], M, y, CW, { gap: 6 })
  y += 8

  y = subhead('Moving around', y)
  const moves = [
    ['Pan', 'Space-drag, middle-mouse drag, or the Pan tool (H)'],
    ['Zoom', 'Ctrl-scroll, trackpad pinch, or the zoom control (10%–800%)'],
    ['Select', 'Click an item; Shift-click to add to the selection'],
    ['Marquee select', 'Drag on empty board to box-select everything inside'],
    ['Zoom levels', 'Click the zoom percentage for Fit and the round stops'],
    ['Fit the board', 'Ctrl 1 (Ctrl 2 fits just the selection, Ctrl 0 is 100%)'],
  ]
  for (const [action, how] of moves) {
    pdf.setFont('Inter', 'bold'); pdf.setFontSize(10); pdf.setTextColor(INK)
    pdf.text(action, M, y)
    pdf.setFont('Inter', 'normal'); pdf.setFontSize(10); pdf.setTextColor(70)
    pdf.text(how, M + 130, y)
    y += 16
  }

  newPage('03 — The Board', 'Sizing, GIFs & organising')
  y = heading('Sizing, GIFs & organising', M + 60)
  y += 26

  y = subhead('Sizing a picture: scale vs. crop', y)
  y = P('Select an image or clip and its handles appear — one at each corner, plus a bar on the left and right edge. Each handle pins the side opposite it. **Drag to scale** — the proportions stay locked, so a reference is never accidentally stretched. **Ctrl-drag the handle to crop** instead: the frame closes in while the picture stays the same size, and **Ctrl-dragging the picture itself** slides it inside that crop. **Shift-drag** is a free resize, for when you really do mean to squash something. **Reset size** (right-click) puts a picture back at its natural proportions.', y)
  y += 18

  y = subhead('GIFs and clips', y)
  y = P('Drop a GIF and it plays on the board — with a real transport, not just a looping picture. Hover the card for **Play/Pause** and a **frame scrubber**: pause holds the exact frame you were looking at, and the camera button drops the current frame onto the board as its own still. Video clips scrub and stream the same way; clips your system can\'t play directly are converted on the spot, with nothing extra to install.', y)
  y += 18

  y = subhead('Organising', y)
  y = P('Select two or more items and a floating toolbar appears above the selection: align (left/centre/right, top/middle/bottom), distribute evenly, frame, or lock. Drag the edge handles of a multi-selection to scale the whole set together.', y)
  y += 18

  y = subhead('Copy & paste — inside Palma and out', y)
  y = P('`Ctrl C` copies the selection to Palma\'s own clipboard _and_ to your system clipboard — a single image copies as real image bytes (paste it into Photoshop, Discord, anywhere). `Ctrl V` is one smart paste: an image on your system clipboard pastes as an image; otherwise Palma prefers your last in-app copy (so frames and positions come back intact).', y)
  y += 14
  calloutBox('Grid snap is always on.', 'Every item settles onto a 24px grid as you drop or release it, so boards stay crisp without you fighting alignment by eye.', M, y, CW)

  // ------------------------------------------------------------ 04 frames ----
  section('04', 'Curation', 'Frames')
  y = heading('Frames', M + 60)
  y = dek("Where the board is deliberately messy, frames are where a project's point of view gets built.", y + 26, CW)
  y += 14
  y = P('Select the references that belong together and press `Ctrl G` (or **Frame selection** in the toolbar). They gain a coloured outline, a soft wash and a title chip — name it after the direction it holds: colour, type, material, motion, composition, whatever the project needs.', y)
  y += 18

  y = subhead('Layouts', y)
  y = P('A frame toolbar offers four layouts: **Free** leaves everything where you put it, while **Grid**, **Masonry** and **Row** arrange the members with an even gap and re-flow whenever something changes. Pictures are never cropped to fit.', y)
  y += 18

  y = subhead('Working inside a frame', y)
  y = bulletList([
    '**Click the title chip** to pick the whole frame — drag it to move everything together, or drag its edge handles to scale it.',
    '**Click a member** to select just that item. Drag it within a Grid, Masonry or Row frame and the frame re-flows around its new spot; drag it out to free it, or onto another frame to move it there.',
    '**Click the colour dot** on the title chip (or the palette button in the toolbar) to choose from ten swatches or a custom colour.',
    '**Duplicate as new direction** copies a frame beside the original ("Mood" becomes "Mood B"), so you can try a variation without losing the first.',
    '**Rename** and **Unframe** sit in the same toolbar; `Ctrl Shift G` unframes from the keyboard.',
  ], M, y, CW, { gap: 6 })
  y += 8
  calloutBox('Frames travel.', 'Export can render chosen frames on their own — one PDF page each — and the Process Brief is built from them. See section 11.', M, y, CW)

  // ---------------------------------------------------------- 05 palettes ----
  section('05', 'Colour', 'Palettes & swatches')
  y = heading('Palettes & swatches', M + 60)
  y = dek('Colour lives on the board as swatches: a circle in the colour, with its hex beneath.', y + 26, CW)
  y += 14

  y = subhead('A palette from your pictures', y)
  y = P("Select a single picture — or pick a whole frame by its title chip — and its palette appears in a strip just under it. **Click a colour** to save it as a swatch; **Save all** keeps the whole palette. Saved colours collect in their own **palette frame** beside the source, named after it (a frame called \"Mood\" gets \"Mood palette\"). Saving more colours from the same source adds to that frame instead of starting another.", y)
  y += 18

  y = subhead('The eyedropper', y)
  y = P('Press `I` (or the eyedropper in the dock) to sample any pixel on your screen — inside Palma or in any other app. Each pick lands as a swatch, and further picks line up in a row beside it.', y)
  y += 18

  y = subhead('Using swatches', y)
  y = P('**Double-click a swatch** to copy its hex. Swatches move, scale, frame, link and export like any other item, so a palette can sit right next to the references it came from.', y)
  y += 14
  const pal = ['#2b2a28', '#8a6a4f', '#c9a27e', '#e9dcc8', '#6f7f6a', '#3d5a78']
  const sw = 46, sg = 26
  pal.forEach((hex, i) => {
    const r = parseInt(hex.slice(1, 3), 16), g = parseInt(hex.slice(3, 5), 16), b = parseInt(hex.slice(5, 7), 16)
    const cx = M + i * (sw + sg)
    pdf.setFillColor(r, g, b)
    pdf.circle(cx + sw / 2, y + sw / 2, sw / 2, 'F')
    pdf.setFont('Mono', 'normal'); pdf.setFontSize(8); pdf.setTextColor(90)
    pdf.text(hex.toUpperCase(), cx + sw / 2, y + sw + 14, { align: 'center' })
  })

  // ------------------------------------------------- 06 labels, notes, links --
  section('06', 'Annotation', 'Labels, notes & links')
  y = heading('Labels, notes & links', M + 60)
  y += 26

  y = subhead('Labels', y)
  y = P('**Double-click empty board** for a label: bare text with no card, like a floating topic in a mind map. It sizes itself to the text; `Enter` finishes (`Shift Enter` for a new line), and an empty label removes itself. Select a label and drag any handle to scale its text; right-click and choose **Reset text size** goes back to the default.', y)
  y += 18

  y = subhead('Notes', y)
  y = P('Right-click the board and choose **Add note** (or **Note** in the dock) for a sticky note. Notes come in paper, ink and six marker colours — yellow, orange, pink, green, blue and violet — and the text turns light on the dark ones. **Drag a corner** and the text grows or shrinks with the note; the side handles (or Shift) just reflow it.', y)
  y += 18

  y = subhead('Links', y)
  y = P('Drag the small dot above any item onto another item to link them — useful for a before/after, a sequence, or a cause and effect. Drop the link on empty board instead and it grows a new linked label. Select a link to make it a **curve**, **elbow** or **straight** line, bend it, dash it, add arrows or a label.', y)
  y += 18

  y = subhead('Breaking links', y)
  y = P('Drag either end of a link off onto empty board, **Alt-click** it, or use **Break link** in its toolbar. Right-click an item and choose **Break links** clears every link on it. All of it is undoable.', y)
  y += 14
  calloutBox('Comments became notes.', 'Palma 1.5 retired comments: every comment in an older project was turned into a note with the same text and a matching colour, so nothing was lost.', M, y, CW)

  // ------------------------------------------------------- 07 shortcuts -----
  section('07', 'Reference', 'Keyboard shortcuts')
  y = heading('Keyboard shortcuts', M + 60)
  y += 20
  P('Press `?` on the board any time to bring this list up in-app.', y)
  y += 26

  const shortcuts = [
    ['Select / add to selection', 'Click · Shift-click'],
    ['Marquee select', 'Drag on empty board'],
    ['Select all', 'Ctrl A'],
    ['Copy · Paste · Duplicate', 'Ctrl C · Ctrl V · Ctrl D'],
    ['Frame · Unframe', 'Ctrl G · Ctrl Shift G'],
    ['Lock · Unlock', 'Ctrl L'],
    ['Send to Storyboard', 'Ctrl B'],
    ['Select tool · Pan tool', 'V · H'],
    ['Connect items', 'Drag the dot above an item'],
    ['Break a link', 'Alt-click it · drag an end off'],
    ['Rearrange a frame · take an item out', 'Drag inside it · drag it out'],
    ['Delete selection', 'Del · Backspace'],
    ['Nudge (fine with Shift)', 'Arrow keys'],
    ['Undo · Redo', 'Ctrl Z · Ctrl Shift Z'],
    ['Pan', 'Space-drag · middle-drag'],
    ['Zoom', 'Ctrl-scroll · pinch · +/−'],
    ['100% · Fit board · Fit selection', 'Ctrl 0 · Ctrl 1 · Ctrl 2'],
    ['Scale media (aspect locked)', 'Drag the corner handle'],
    ['Scale a frame or selection', 'Drag its edge handles'],
    ['Crop media · move inside the crop', 'Ctrl-drag the handle · the picture'],
    ['Stretch freely', 'Shift-drag the handle'],
    ['Add label', 'Double-click empty board'],
    ['Add note', 'Right-click, Add note'],
    ['Scale a note and its text', 'Drag a corner (side: reflow)'],
    ['Pick a colour from anywhere', 'I'],
    ["Save a picture's colours", 'Select it · click a colour'],
    ["Copy a swatch's hex", 'Double-click it'],
    ['Deselect', 'Esc'],
    ['This sheet, in-app', '?'],
  ]
  const keyLikeCols = new Set(['Select all', 'Copy · Paste · Duplicate', 'Frame · Unframe', 'Lock · Unlock', 'Send to Storyboard', 'Select tool · Pan tool', 'Delete selection', 'Undo · Redo', '100% · Fit board · Fit selection', 'Pick a colour from anywhere', 'Deselect', 'This sheet, in-app'])
  pdf.setFont('Inter', 'bold'); pdf.setFontSize(8.5); pdf.setTextColor(INK_SOFT)
  pdf.text('ACTION', M, y, { charSpace: 1 })
  pdf.text('SHORTCUT', M + 250, y, { charSpace: 1 })
  y += 8
  hr(y); y += 16
  for (const [action, how] of shortcuts) {
    pdf.setFont('Inter', 'normal'); pdf.setFontSize(9.5); pdf.setTextColor(INK)
    pdf.text(action, M, y)
    if (keyLikeCols.has(action)) {
      keyCombo(how, M + 250, y)
    } else {
      pdf.setTextColor(70)
      pdf.text(how, M + 250, y)
    }
    y += 18
    pdf.setDrawColor(238); pdf.setLineWidth(0.5)
    pdf.line(M, y - 7, W - M, y - 7)
  }
  y += 6
  calloutBox('On macOS,', 'use **Cmd** wherever this guide shows `Ctrl`.', M, y, CW)

  // ------------------------------------------------------- 08 storyboard ----
  section('08', 'Sequencing', 'Storyboard', 'Storyboard — sequencing shots')
  y = heading('Storyboard', M + 60)
  y = dek('References become an ordered sequence of shots, with timing.', y + 26, CW)
  y += 14
  y = P('Where the board is a pile and its frames are a curation, the Storyboard is an **order**. It is deliberately not a canvas: panels reflow into rows and their position in the sequence is the only thing that decides their number, so a board can never show you shot 04 sitting where shot 07 belongs.', y)
  y += 18

  y = subhead('Getting shots in', y)
  y = P('Select anything on the board and press `Ctrl B` (or right-click and choose **Send to Storyboard**). Each reference lands as the next shot in the sequence. Only images and clips can be panels. **Add panel** drops an empty frame, which is how you block a story out before you have the pictures for it.', y)
  y += 18

  y = subhead('Reordering', y)
  y = P('Drag a panel by its picture and drop it between any two others — a caret shows where it will land, and every panel renumbers itself the moment you let go.', y)
  y += 18

  y = subhead('Framing', y)
  y = P('Every panel on a board is the same shape, set once with the **Frame** control (16:9, 2.39:1, 4:3, 1:1, 4:5, 9:16). **Ctrl-drag inside a panel** slides the picture within it and **Ctrl-scroll** zooms it. Framing is remembered proportionally, so changing the frame shape or panel size never distorts the picture.', y)
  y += 18

  y = subhead('Action, camera, timing', y)
  y = P('Under each panel: what happens, how the camera moves, and how long the shot holds. The durations add up to the runtime shown at the top left — so a board tells you not just what the piece looks like but how long it runs.', y)
  y += 14
  calloutBox('Panels are uniform on purpose.', 'You size them all at once with S / M / L rather than one at a time — a storyboard where one shot is bigger than another is saying something you probably did not mean.', M, y, CW)

  // ------------------------------------------------------------ 09 notes ----
  section('09', 'Writing', 'Notes')
  y = heading('Notes', M + 60)
  y += 26
  y = P("Every project has one **Notes** page — a single ruled page for the thinking that doesn't belong on a board: brief notes, a client quote, a stray idea, a to-do list.", y)
  y += 12
  y = P("It's a lightweight rich-text editor — bold, italic, strikethrough, inline code, headings, quotes and lists — formatted with the toolbar at the top, not typed markdown. Everything saves as you type.", y)
  y += 18

  y = subhead('The ruled page', y)
  y = P('The page is ruled like a notebook, in plain monochrome: black lines on white in light mode, white lines on black in dark. List numbers and bullets sit in the margin rather than beside the text, the way you would write them by hand.', y)
  y += 16
  calloutBox('Notes travel.', "Anything written here can go into the Process Brief's Notes page on export — see section 11.", M, y, CW)

  // ----------------------------------------------------------- 10 library ----
  section('10', 'Reference', 'Library')
  y = heading('Library', M + 60)
  y += 26
  y = P('The Library (in the sidebar) is a flat grid of every image and video across every project in Palma — a fast way to find something you remember but can\'t place. Click a thumbnail to open it full-size; a broken reference shows as a clearly labelled placeholder rather than a silent gap, so you always know when a source file has moved or been deleted on disk.', y)
  y += 12
  P('Because Palma keeps images by their real disk path (or, for pasted and web content, a stable embedded copy), an asset keeps showing up here across restarts — even if you later reorganise the project\'s board.', y)

  // --------------------------------------------------------- 11 exporting --
  section('11', 'Sharing your work', 'Exporting & the Process Brief')
  y = heading('Exporting & the Process Brief', M + 60)
  y += 26
  y = P('**Export** (at the end of the board\'s dock) offers three things:', y)
  y += 10
  y = bulletList([
    '**Board** — the whole canvas as it looks, as a PNG or PDF at 1× or 2×: frames with their outline and title, links in their real style, labels at their size, and clips as their poster frame.',
    '**Frames** — the frames you choose. As a PNG they appear as they sit on the board; as a PDF, each frame gets a page of its own.',
    '**Process Brief** — a multi-page **landscape** PDF: a cover with the project name, a page for each frame, then — if you keep them ticked — the **Storyboard**, your **Notes**, and **the whole board, at the end**. A preview shows the document before you save it.',
  ], M, y, CW, { gap: 8 })
  y += 8
  y = calloutBox('Light or dark.', "Every export can be drawn in the light or the dark look, and it starts on whichever the app is using. Files are named after the project, and an empty export says so instead of closing silently.", M, y, CW)
  y += 18
  P('The Process Brief is the artifact built for sharing outside Palma — with a client, a teammate, or your own archive: the raw material, the directions you framed, and your notes, in one file.', y)

  // ------------------------------------------------------------ 12 clipper --
  section('12', 'Collecting from the web', 'The Palma Clipper', 'The Palma Clipper (coming soon)')
  y = heading('The Palma Clipper', M + 60)
  y += 26
  y = calloutBox('Coming soon.', 'The Palma Clipper is on the way and not available yet. This section previews how it will work — the right-click "Save image to Palma" option will arrive in a future update.', M, y, CW)
  y += 18
  y = P('The Palma Clipper will be a small browser extension (Chrome, Edge, Brave, Arc, and Firefox) that adds a right-click **"Save image to Palma"** option on any image on the web.', y)
  y += 12
  const steps = [
    'Make sure Palma is running — the extension talks to a small local server it hosts on your machine.',
    'Right-click any image on a page and choose **Save image to Palma**.',
    "It lands on the open project's board — or the Inbox project if nothing's open.",
  ]
  steps.forEach((s, i) => {
    pdf.setFont('Inter', 'bold'); pdf.setFontSize(10.5); pdf.setTextColor(INK)
    pdf.text(`${i + 1}.`, M, y + 2)
    y = richParagraph(s, M + 18, y, CW - 18, { lineHeight: 16 })
    y += 8
  })
  y += 8
  P("The extension only ever talks to Palma on your own computer — it never sends anything to a remote server, and the local server rejects any request that doesn't come from the extension itself.", y)

  // --------------------------------------------------------- 13 appearance --
  section('13', 'Appearance', 'Light & dark', 'Appearance — light & dark')
  y = heading('Light & dark', M + 60)
  y += 26
  y = P("Palma starts in a light theme. The **sun/moon switch** at the foot of the sidebar switches the whole app — sidebar, tabs, board, everything — into a soft dark theme. The icon shows what you'll switch _to_: a moon in light mode, a sun in dark mode.", y)
  y += 12
  y = P("It's a sticky choice: it doesn't reset when you move between projects or tabs, and it's remembered the next time you open Palma.", y)
  y += 12
  P("Dark mode keeps the same flat board and monochrome tools — it's a change of lighting, not a different app. Exports start in whichever look you're using.", y)

  // -------------------------------------------------------------- 14 tips --
  section('14', 'Workflow', 'Tips for a clean workflow')
  y = heading('Tips for a clean workflow', M + 60)
  y += 30
  const tips = [
    ['Let the board stay messy', "Resist tidying as you go — the board's first job is to hold everything without judgement. Frame things once you can see what the project needs, and Tidy whatever is left."],
    ['Frame directions, not folders', "Name each frame after the decision it stands for — \"Warm brass\", \"Night city\" — rather than a category. Duplicate a frame to try a variation without losing the original."],
    ['Save the palette while you look', "Select a frame and click the colours that matter as you go. The palette frame grows beside it, so the colour story is written down before you forget it."],
    ['Label instead of relying on memory', "A label or note next to the exact picture it's about survives far longer than a mental note — and a link shows why two references belong together."],
    ['Export a Process Brief before a review', "It's the fastest way to hand someone the whole story of a project — the raw material, the framed directions, the sequence and your notes — in one file they can open anywhere."],
  ]
  for (const [title, body] of tips) {
    const bodyLines = pdf.splitTextToSize(body, CW - 32)
    const boxH = bodyLines.length * 15 + 34
    pdf.setDrawColor(224); pdf.setLineWidth(0.75); pdf.setFillColor(255, 255, 255)
    pdf.roundedRect(M, y, CW, boxH, 4, 4, 'FD')
    pdf.setFont('Inter', 'bold'); pdf.setFontSize(10); pdf.setTextColor(INK)
    pdf.text(title.toUpperCase(), M + 16, y + 20, { charSpace: 0.6 })
    richParagraph(body, M + 16, y + 38, CW - 32, { lineHeight: 15 })
    y += boxH + 14
  }

  // ------------------------------------------------- contents, filled in ----
  pdf.setPage(2)
  let ty = M + 96
  for (const [num, title, page] of toc) {
    pdf.setFont('Inter', 'normal'); pdf.setFontSize(9.5); pdf.setTextColor(INK_SOFT)
    pdf.text(num, M, ty)
    pdf.setFont('Inter', 'bold'); pdf.setFontSize(12.5); pdf.setTextColor(INK)
    pdf.text(title, M + 22, ty)
    pdf.setFont('Inter', 'normal'); pdf.setFontSize(11); pdf.setTextColor(INK_SOFT)
    pdf.text(page, W - M, ty, { align: 'right' })
    pdf.setDrawColor(230); pdf.setLineWidth(0.5)
    pdf.line(M, ty + 10, W - M, ty + 10)
    ty += 33
  }
  pdf.setPage(pdf.getNumberOfPages())

  // -------------------------------------------------------------- closing --
  pdf.addPage(); paper()
  const closingLogo = await logoPng('#0a0a0a', 60)
  const closingText = 'POWERED BY PALMA'
  const closingSpace = 2.2
  pdf.setFont('Inter', 'bold'); pdf.setFontSize(10); pdf.setTextColor(INK_SOFT)
  const closingTextW = pdf.getTextWidth(closingText) + closingSpace * (closingText.length - 1)
  const blockTop = H / 2 - 60
  pdf.addImage(closingLogo.dataUrl, 'PNG', (W - closingLogo.w) / 2, blockTop, closingLogo.w, closingLogo.h)
  pdf.text(closingText, (W - closingTextW) / 2, blockTop + closingLogo.h + 28, { charSpace: closingSpace })

  fs.writeFileSync(OUT_PATH, Buffer.from(pdf.output('arraybuffer')))
  console.log('Wrote', OUT_PATH)
}

build().catch((err) => { console.error(err); process.exit(1) })
