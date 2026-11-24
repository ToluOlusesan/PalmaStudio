// Electron main process — the native layer for the desktop build, mirroring the
// Tauri Rust commands in src-tauri/src/lib.rs so the React frontend runs
// unchanged. CommonJS (.cjs) so it loads cleanly even though package.json is
// "type": "module".
const { app, BrowserWindow, Menu, ipcMain, dialog, protocol, shell } = require('electron')
const { autoUpdater } = require('electron-updater')
const fs = require('fs')
const fsp = require('fs/promises')
const path = require('path')
const { Readable } = require('stream')
const windowState = require('./windowState.cjs')
const { startClipServer } = require('./clipServer.cjs')
const { downloadBestImage, pagePreview } = require('./imageSource.cjs')

const isDev = !!process.env.ELECTRON_DEV

// Opt-in escape hatch for remote/headless QA machines with no usable GPU
// process. It never changes a normal packaged launch.
if (process.env.PALMA_DISABLE_GPU) {
  app.disableHardwareAcceleration()
  app.commandLine.appendSwitch('disable-gpu')
}

// Let UI verification use an isolated project cache while an installed Palma
// window is open. This override is opt-in and never applies to packaged builds.
if (isDev && process.env.PALMA_DEV_USER_DATA) {
  const dir = path.resolve(process.env.PALMA_DEV_USER_DATA)
  fs.mkdirSync(dir, { recursive: true })
  app.setPath('userData', dir)
}

// Local files (project assets) are served to <img>/<video> through a custom,
// privileged scheme rather than file:// (which CSP/webSecurity would block).
// The renderer builds palma://localhost/<urlencoded-abs-path> via the preload
// bridge — the Electron equivalent of Tauri's convertFileSrc / asset: protocol.
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'palma',
    // corsEnabled is essential: the colour-extraction features request these
    // images crossOrigin="anonymous". Without it Chromium blocks the cross-origin
    // request before our handler runs, so the CORS response header never applies
    // and the image fails to load. With it, the request reaches the handler and
    // the access-control-allow-origin header below keeps the canvas untainted.
    privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true },
  },
])

const MIME = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  svg: 'image/svg+xml',
  bmp: 'image/bmp',
  heic: 'image/heic',
  mp4: 'video/mp4',
  mov: 'video/quicktime',
  webm: 'video/webm',
  m4v: 'video/x-m4v',
  avi: 'video/x-msvideo',
  mkv: 'video/x-matroska',
  ts: 'video/mp2t',
  m2ts: 'video/mp2t',
}

function extFromMime(contentType) {
  const type = (contentType || '').split(';')[0].trim().toLowerCase()
  if (type === 'image/jpeg') return 'jpg'
  if (type === 'image/svg+xml') return 'svg'
  if (type.startsWith('image/')) return type.slice('image/'.length).replace(/[^a-z0-9]/g, '') || 'png'
  return 'png'
}

function safeFolderName(name) {
  return (name || 'Untitled')
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60) || 'Untitled'
}

function createWindow() {
  const saved = windowState.getBounds({ width: 1280, height: 820 })
  const win = new BrowserWindow({
    width: saved.width,
    height: saved.height,
    ...(saved.x != null ? { x: saved.x, y: saved.y } : {}),
    minWidth: 880,
    minHeight: 600,
    backgroundColor: '#0a0a0a',
    autoHideMenuBar: true,
    frame: false, // custom in-app title bar (components/TitleBar.jsx) supplies the chrome
    title: 'Palma',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false, // lets the preload use webUtils.getPathForFile for dropped files
    },
  })

  windowState.track(win)
  if (saved.maximized) win.maximize()

  // The board owns Ctrl+0 / Ctrl+= / Ctrl+- (zoom to 100% / in / out). Chromium's
  // default menu claims those same accelerators for PAGE zoom and wins, which
  // magnified the entire UI — chrome, sidebar and all — instead of the canvas,
  // and left the window stuck at whatever factor you'd nudged it to. The menu is
  // hidden anyway (frameless window), so remove it outright and pin the page
  // scale to 1, repairing any window already stuck from an earlier build.
  win.webContents.on('did-finish-load', () => {
    win.webContents.setZoomFactor(1)
    win.webContents.setVisualZoomLevelLimits(1, 1)
  })
  // Chromium's own Ctrl+wheel page zoom isn't menu-driven, so dropping the menu
  // didn't disable it — it only removed the Ctrl+0 that used to undo it. Snap
  // straight back to 100%: an accidental Ctrl+wheel over the sidebar or a list
  // would otherwise leave the whole UI magnified with no way out but a restart.
  // The canvas and storyboard consume their own Ctrl+wheel before it gets here.
  win.webContents.on('zoom-changed', () => {
    win.webContents.setZoomFactor(1)
  })

  // Removing the menu also takes the devtools accelerator with it, so put that
  // back for development.
  if (isDev) {
    win.webContents.on('before-input-event', (_e, input) => {
      const devtools =
        input.key === 'F12' || (input.control && input.shift && input.key.toLowerCase() === 'i')
      if (input.type === 'keyDown' && devtools) win.webContents.toggleDevTools()
    })
  }

  // Keep the renderer's maximise/restore icon in sync with the actual state.
  win.on('maximize', () => win.webContents.send('window-maximized', true))
  win.on('unmaximize', () => win.webContents.send('window-maximized', false))

  if (isDev) win.loadURL('http://localhost:5173')
  else win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'))
}

// Window controls for the frameless chrome — driven by the custom title bar.
ipcMain.on('window-minimize', (e) => BrowserWindow.fromWebContents(e.sender)?.minimize())
ipcMain.on('window-toggle-maximize', (e) => {
  const w = BrowserWindow.fromWebContents(e.sender)
  if (!w) return
  w.isMaximized() ? w.unmaximize() : w.maximize()
})
ipcMain.on('window-close', (e) => BrowserWindow.fromWebContents(e.sender)?.close())

app.whenReady().then(() => {
  Menu.setApplicationMenu(null) // see createWindow: frees Ctrl+0/+/- for the canvas

  // Serve a local file by absolute path encoded into the palma:// URL.
  // The Access-Control-Allow-Origin header is essential: the colour-extraction
  // features (Mood Distiller, Skin Panel, Project Skin, board thumbnails) load
  // these images with crossOrigin="anonymous" and draw them to a <canvas> to read
  // pixels. Without CORS the image either fails to load or taints the canvas, so
  // getImageData()/toDataURL() throw and those features silently produce nothing.
  protocol.handle('palma', async (request) => {
    try {
      const u = new URL(request.url)
      const filePath = decodeURIComponent(u.pathname).replace(/^\//, '')
      const { size } = await fsp.stat(filePath)
      const ext = path.extname(filePath).slice(1).toLowerCase()
      const headers = {
        'content-type': MIME[ext] || 'application/octet-stream',
        'access-control-allow-origin': '*',
        'cache-control': 'no-cache',
        'accept-ranges': 'bytes',
      }
      // Chromium seeks media by issuing Range requests; answering them with the
      // whole file (200) makes <video> unseekable — scrubbing snapped back to 0
      // and big files were read fully into memory. Serve 206 slices instead.
      const range = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get('range') || '')
      if (range && size > 0) {
        let start = range[1] === '' ? size - Number(range[2]) : Number(range[1])
        let end = range[1] === '' || range[2] === '' ? size - 1 : Number(range[2])
        start = Math.max(0, start)
        end = Math.min(end, size - 1)
        if (start > end) {
          return new Response(null, { status: 416, headers: { ...headers, 'content-range': `bytes */${size}` } })
        }
        const stream = Readable.toWeb(fs.createReadStream(filePath, { start, end }))
        return new Response(stream, {
          status: 206,
          headers: { ...headers, 'content-range': `bytes ${start}-${end}/${size}`, 'content-length': String(end - start + 1) },
        })
      }
      const stream = Readable.toWeb(fs.createReadStream(filePath))
      return new Response(stream, { headers: { ...headers, 'content-length': String(size) } })
    } catch {
      return new Response('Not found', {
        status: 404,
        headers: { 'access-control-allow-origin': '*' },
      })
    }
  })

  createWindow()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })

  // Local ingest server for the Palma browser extension — delivers clips to the
  // first open window.
  startClipServer(() => BrowserWindow.getAllWindows()[0] || null)

  // Auto-update: check on launch and download in the background, then show a
  // native notification when an update is ready. No-ops gracefully (caught)
  // until a release feed is configured (build.publish in package.json + a host).
  if (!isDev) {
    autoUpdater.checkForUpdatesAndNotify().catch(() => {})
  }
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

// ---- IPC: 1:1 with the Tauri Rust commands (same args, same return shapes) ---

// ensure_project: scaffold <dir>/assets and <dir>/assets/frames.
ipcMain.handle('ensure-project', async (_e, dir) => {
  for (const sub of ['assets', 'assets/frames']) {
    await fsp.mkdir(path.join(dir, sub), { recursive: true })
  }
  return true
})

// save_asset: decode base64 into <dir>/<rel>, return the absolute path written.
ipcMain.handle('save-asset', async (_e, dir, rel, b64) => {
  const full = path.join(dir, rel)
  await fsp.mkdir(path.dirname(full), { recursive: true })
  await fsp.writeFile(full, Buffer.from(b64, 'base64'))
  return full
})

// save_session: write the session JSON to <dir>/palma.json, return its path.
ipcMain.handle('save-session', async (_e, dir, json) => {
  await fsp.mkdir(dir, { recursive: true })
  const full = path.join(dir, 'palma.json')
  await fsp.writeFile(full, json, 'utf8')
  return full
})

// read_session: read <dir>/palma.json, or null when it doesn't exist yet.
ipcMain.handle('read-session', async (_e, dir) => {
  try {
    return await fsp.readFile(path.join(dir, 'palma.json'), 'utf8')
  } catch (e) {
    if (e.code === 'ENOENT') return null
    throw e
  }
})

// scan_projects: collect palma.json from root and one level of subfolders.
ipcMain.handle('scan-projects', async (_e, root) => {
  const out = []
  const take = async (p) => {
    try {
      out.push(await fsp.readFile(path.join(p, 'palma.json'), 'utf8'))
    } catch {
      /* no palma.json here */
    }
  }
  await take(root)
  try {
    const entries = await fsp.readdir(root, { withFileTypes: true })
    for (const e of entries) if (e.isDirectory()) await take(path.join(root, e.name))
  } catch {
    /* unreadable root */
  }
  return out
})

// Native directory picker.
ipcMain.handle('pick-directory', async (_e, title) => {
  const res = await dialog.showOpenDialog({ title, properties: ['openDirectory'] })
  return res.canceled || !res.filePaths.length ? null : res.filePaths[0]
})

// Native file picker — used to relink a missing asset.
ipcMain.handle('pick-file', async (_e, { title, filters } = {}) => {
  const res = await dialog.showOpenDialog({
    title: title || 'Choose a file',
    properties: ['openFile'],
    filters: filters || [],
  })
  return res.canceled || !res.filePaths.length ? null : res.filePaths[0]
})

// Save a base64 payload to a user-chosen location (board export, etc.).
ipcMain.handle('save-file', async (_e, { defaultName, b64, filters } = {}) => {
  const res = await dialog.showSaveDialog({ defaultPath: defaultName, filters: filters || [] })
  if (res.canceled || !res.filePath) return null
  await fsp.writeFile(res.filePath, Buffer.from(b64, 'base64'))
  return res.filePath
})

// Reveal a file in the OS file manager / open a folder.
ipcMain.handle('reveal-in-folder', (_e, p) => {
  shell.showItemInFolder(p)
  return true
})
ipcMain.handle('open-path', (_e, p) => shell.openPath(p))

// Default folder for the auto-provisioned Inbox project (browser-extension
// clips land here). Lives under userData so it needs no user choice.
ipcMain.handle('get-inbox-dir', () => path.join(app.getPath('userData'), 'Inbox'))

ipcMain.handle('get-default-project-dir', (_e, name) => {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  return path.join(app.getPath('userData'), 'Projects', `${safeFolderName(name)}-${stamp}`)
})

// Copy an asset file from one project's folder into another's (Move/Copy to
// project). Returns the new absolute path, or null.
ipcMain.handle('copy-asset', async (_e, srcPath, targetDir, rel) => {
  try {
    const full = path.join(targetDir, rel)
    await fsp.mkdir(path.dirname(full), { recursive: true })
    await fsp.copyFile(srcPath, full)
    return full
  } catch {
    return null
  }
})

// Recursively delete a file or folder on disk (project purge: wipe a project's
// assets/ folder, or its whole folder). Guarded so a bad/empty path or a drive
// root can never trigger a catastrophic recursive delete.

// Remux a container Chromium can't demux (MPEG-TS) or whose audio it can't
// decode (AC3/DTS in MKV) into a faststart MP4 next to the original. Video is
// stream-copied (fast, lossless); audio is re-encoded to AAC. Uses the
// bundled ffmpeg-static binary (a dependency since 1.4.4, unpacked from the
// asar), else an ffmpeg on PATH; null if neither.
function ffmpegBinary() {
  try {
    const p = require('ffmpeg-static')
    if (p) {
      const unpacked = p.replace('app.asar', 'app.asar.unpacked')
      if (fs.existsSync(unpacked)) return unpacked
    }
  } catch { /* not installed */ }
  return 'ffmpeg'
}
const remuxJobs = new Map()
ipcMain.handle('remux-video', (_e, srcPath) => {
  if (!srcPath || !fs.existsSync(srcPath)) return null
  const out = srcPath.replace(/\.[^.\/]+$/, '') + '.palma.mp4'
  if (fs.existsSync(out)) return out
  if (remuxJobs.has(out)) return remuxJobs.get(out)
  const part = out + '.part'
  const job = new Promise((resolve) => {
    const { spawn } = require('child_process')
    let proc
    try {
      proc = spawn(ffmpegBinary(), ['-y', '-v', 'error', '-i', srcPath, '-map', '0:v:0', '-map', '0:a:0?',
        '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', '-f', 'mp4', part], { windowsHide: true })
    } catch {
      return resolve(null)
    }
    proc.on('error', () => resolve(null))
    proc.on('close', async (code) => {
      // Only a clean exit is promoted to the final name, so an interrupted run
      // (quit/crash mid-convert) never leaves a truncated file that the
      // existsSync fast-path above would later trust.
      if (code === 0) {
        try {
          await fsp.rename(part, out)
          return resolve(out)
        } catch { /* fall through */ }
      }
      fsp.rm(part, { force: true }).catch(() => {})
      resolve(null)
    })
  }).finally(() => remuxJobs.delete(out))
  remuxJobs.set(out, job)
  return job
})
ipcMain.handle('delete-path', async (_e, target) => {
  try {
    if (typeof target !== 'string') return false
    const full = path.resolve(target)
    // Refuse empty, relative-resolved-to-cwd, or a filesystem/drive root
    // (e.g. "C:\\", "/", "\\\\server\\share").
    const { root } = path.parse(full)
    if (!full || full === root) return false
    await fsp.rm(full, { recursive: true, force: true })
    return true
  } catch {
    return false
  }
})

// Download an internet image through the native process. Renderer fetches are
// often blocked by CORS/hotlink rules, while pasted URL images need to become
// durable project assets instead of brittle remote references. downloadBestImage
// upgrades the URL to the largest version the host serves first (a Pinterest
// grid thumbnail is a 236px crop of the real upload) — see imageSource.cjs.
ipcMain.handle('download-image-url', async (_e, rawUrl) => {
  try {
    const url = new URL(rawUrl)
    if (!['http:', 'https:'].includes(url.protocol)) return null
    const got = await downloadBestImage(url.toString())
    if (!got) return null
    return {
      dataUrl: `data:${got.contentType};base64,${got.buffer.toString('base64')}`,
      ext: extFromMime(got.contentType),
      url: got.url,
    }
  } catch {
    return null
  }
})

// Resolve an ordinary web page (including social posts) to its Open Graph or
// Twitter-card image. The renderer persists the returned data locally, exactly
// as it does for a directly pasted image URL.
ipcMain.handle('preview-link-url', async (_e, rawUrl) => {
  try {
    const got = await pagePreview(rawUrl)
    if (!got) return null
    return {
      dataUrl: `data:${got.contentType};base64,${got.buffer.toString('base64')}`,
      ext: extFromMime(got.contentType),
      title: got.title || '',
      pageUrl: got.pageUrl,
      imageUrl: got.imageUrl,
    }
  } catch {
    return null
  }
})

ipcMain.handle('open-external-url', async (_e, rawUrl) => {
  try {
    const url = new URL(rawUrl)
    if (!['http:', 'https:'].includes(url.protocol)) return false
    await shell.openExternal(url.toString())
    return true
  } catch {
    return false
  }
})
