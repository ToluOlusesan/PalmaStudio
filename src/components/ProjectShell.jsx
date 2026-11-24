import { useEffect, useState } from 'react'
import { useParams, useNavigate, Navigate } from 'react-router-dom'
import { Check, CircleNotch, ArrowLeft, MoonStars, Sun, Question } from '@phosphor-icons/react'
import PageView from './PageView.jsx'
import Topbar from './Topbar.jsx'
import ModuleTabBar from './ModuleTabBar.jsx'
import ExportModal from './ExportModal.jsx'
import { useProjectStore } from '../store/projectStore.js'
import { useSession } from '../hooks/useSession.js'
import { useSettingsStore } from '../store/settingsStore.js'

import DumpBoard from '../modules/dumpboard/DumpBoard.jsx'
import StoryBoard from '../modules/storyboard/StoryBoard.jsx'
import Scratchpad from '../modules/scratchpad/Scratchpad.jsx'

// The three project views. Older routes (Focus, Project Skin) redirect to the
// Board below.
const TABS = [
  { key: 'dumpboard', label: 'Board' },
  { key: 'storyboard', label: 'Storyboard' },
  { key: 'scratchpad', label: 'Notes' },
]

const REGISTRY = {
  dumpboard: DumpBoard,
  storyboard: StoryBoard,
  scratchpad: Scratchpad,
}

function SaveStatus({ status }) {
  if (status === 'saved')
    return (
      <span className="flex items-center gap-1 text-[11px] text-ink-3">
        <Check size={12} weight="bold" /> Saved
      </span>
    )
  if (status === 'saving')
    return (
      <span className="flex items-center gap-1 text-[11px] text-ink-3">
        <CircleNotch size={12} className="animate-spin" /> Saving
      </span>
    )
  return <span className="text-[11px] text-ink-3">Editing…</span>
}

function BarBtn({ icon: Icon, label, onClick }) {
  return (
    <button
      onClick={onClick}
      title={label}
      aria-label={label}
      className="grid place-items-center w-8 h-8 rounded-lg text-ink-2 hover:text-ink hover:bg-surface-3 transition-colors duration-[120ms]"
    >
      <Icon size={18} weight="regular" />
    </button>
  )
}

export default function ProjectShell() {
  const { id, module } = useParams()
  const navigate = useNavigate()
  const openProject = useProjectStore((s) => s.openProject)
  const project = useProjectStore((s) => s.projectById(id))

  // bump lastOpened once when entering the project
  useEffect(() => {
    if (project) openProject(id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id])

  const { session, status } = useSession(id, module)
  const [exportOpen, setExportOpen] = useState(false)
  const darkMode = useSettingsStore((s) => s.darkMode)
  const toggleDarkMode = useSettingsStore((s) => s.toggleDarkMode)
  const replayTips = useSettingsStore((s) => s.replayTips)

  // Focus (and the older Project Skin) merged into the board as frames in 1.4.
  if (module === 'projectskin' || module === 'moodboard') return <Navigate to={`/project/${id}/dumpboard`} replace />
  if (!REGISTRY[module]) return <Navigate to={`/project/${id}/dumpboard`} replace />
  if (!project && !session) return <Navigate to="/dashboard" replace />

  const Module = REGISTRY[module]
  const name = project?.name || session?.name || 'Untitled'

  return (
    <PageView>
      {/* No side rail inside a project: the canvas gets the full width and the
          Board's tools float in a dock on its bottom edge. The way back to
          Projects and the app-wide toggles ride in the top bar. */}
      <div className="flex-1 min-w-0 min-h-0 flex flex-col overflow-hidden">
        <Topbar
          leading={<BarBtn icon={ArrowLeft} label="Back to projects" onClick={() => navigate('/dashboard')} />}
          crumbs={[{ label: name }]}
          right={
            <>
              <SaveStatus status={status} />
              <span className="w-px h-4 mx-1 bg-[var(--border)]" />
              <BarBtn icon={Question} label="Show tips" onClick={replayTips} />
              <BarBtn
                icon={darkMode ? Sun : MoonStars}
                label={darkMode ? 'Switch to light mode' : 'Switch to dark mode'}
                onClick={toggleDarkMode}
              />
            </>
          }
        />
        <ModuleTabBar projectId={id} tabs={TABS} />
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
          <Module projectId={id} onOpenExport={() => setExportOpen(true)} />
        </div>
      </div>
      <ExportModal open={exportOpen} onClose={() => setExportOpen(false)} context={module} />
    </PageView>
  )
}
