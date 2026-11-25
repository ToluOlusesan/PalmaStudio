import { useEffect } from 'react'
import { useSessionStore } from '../store/sessionStore.js'
import { useCanvasStore } from '../store/canvasStore.js'
import { useFocusStore } from '../store/focusStore.js'
import { useStoryboardStore } from '../store/storyboardStore.js'
import { useProjectStore } from '../store/projectStore.js'
import { captureBoard } from '../utils/captureBoard.js'

const CANVAS_MODULES = ['dumpboard', 'moodboard']

// On leaving a project, refresh its dashboard card: the ref count and a real
// thumbnail captured from the Dump Board. Object URLs are still live during SPA
// navigation, so capture now (async; written back once ready).
function recordSnapshot(projectId) {
  const { session } = useSessionStore.getState()
  // Only snapshot when the live session is genuinely the project we're leaving.
  // If they've diverged, the board in memory belongs to a DIFFERENT project, and
  // capturing it here would write that board as this project's thumbnail.
  if (!session || session.id !== projectId) return
  const items = session.modules?.dumpboard?.items || []
  if (items.length === 0) return
  // References are pictures and clips — not notes, labels or colour swatches.
  const refCount = items.filter((it) => it.type === 'image' || it.type === 'video').length
  useProjectStore.getState().updateProject(projectId, { refCount })

  captureBoard(items).then((thumbnail) => {
    if (thumbnail) useProjectStore.getState().updateProject(projectId, {
      thumbnail,
      thumbnailFormat: 'transparent-webp-v1',
    })
  })
}

// Binds a project + module to the session lifecycle: load on mount/param change,
// and on canvas modules, schedule a debounced save whenever items/view change.
export function useSession(projectId, moduleKey) {
  const loadSession = useSessionStore((s) => s.loadSession)
  const switchModule = useSessionStore((s) => s.switchModule)
  const scheduleSave = useSessionStore((s) => s.scheduleSave)
  const flush = useSessionStore((s) => s.flush)
  const session = useSessionStore((s) => s.session)
  const status = useSessionStore((s) => s.status)

  // Load when the project changes; switch board when only the module changes.
  useEffect(() => {
    const { currentId } = useSessionStore.getState()
    if (currentId !== projectId) loadSession(projectId, moduleKey)
    else switchModule(moduleKey)
    // flush pending saves and refresh the dashboard card snapshot on leave.
    return () => {
      flush()
      recordSnapshot(projectId)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId, moduleKey])

  // Keep the Focus board (zones / queue / placed) and the Storyboard hydrated for
  // the open project, so Send-to-Focus / Send-to-Storyboard and the "sent"
  // indicators work even while the Dump Board is the visible module.
  useEffect(() => {
    if (!session) return
    useFocusStore.getState().loadFromSession(session)
    useStoryboardStore.getState().loadFromSession(session)
  }, [session?.id])

  // Autosave: subscribe to canvas mutations on canvas-backed modules.
  useEffect(() => {
    if (!CANVAS_MODULES.includes(moduleKey)) return
    let first = true
    const unsub = useCanvasStore.subscribe((state, prev) => {
      if (first) {
        first = false
        return
      }
      if (
        state.items !== prev.items ||
        state.edges !== prev.edges ||
        state.panX !== prev.panX ||
        state.panY !== prev.panY ||
        state.zoom !== prev.zoom
      ) {
        scheduleSave()
      }
    })
    return unsub
  }, [moduleKey, scheduleSave])

  return { session, status }
}
