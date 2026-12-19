import { randomUUID } from 'node:crypto'

type Setting = 'enabled' | 'timerEnabled' | 'tasksEnabled'
export type StudyPhase = 'focus' | 'break'

interface StudyDuration {
  phase: StudyPhase
  seconds: number
}

interface StudyTimer {
  phase: StudyPhase
  remainingMs: number
  endsAt: number | null
}

interface StudyTask {
  id: string
  text: string
  done: boolean
}

export interface StudyState {
  enabled: boolean
  timerEnabled: boolean
  tasksEnabled: boolean
  timer: StudyTimer | null
  tasks: StudyTask[]
  recentDurations?: StudyDuration[]
}

export const defaultStudy: StudyState = {
  enabled: false, timerEnabled: true, tasksEnabled: true, timer: null, tasks: [],
}

export type StudyAction =
  | { kind: 'configure'; setting: Setting; enabled: boolean }
  | ({ kind: 'start' } & StudyDuration)
  | { kind: 'pause' | 'resume' | 'reset' }
  | { kind: 'add-task'; text: string }
  | { kind: 'set-task'; id: string; done: boolean }
  | { kind: 'remove-task'; id: string }

export function parseStudyAction(value: unknown): StudyAction | null {
  if (!value || typeof value !== 'object' || !('kind' in value)) return null
  const action = value as Record<string, unknown>
  const { kind, setting, enabled, phase, minutes, seconds, text, id, done } = action
  if (kind === 'configure' && (setting === 'enabled' || setting === 'timerEnabled' || setting === 'tasksEnabled') &&
      typeof enabled === 'boolean') return { kind, setting, enabled }
  if (kind === 'start' && (phase === 'focus' || phase === 'break')) {
    const duration = seconds ?? (typeof minutes === 'number' && Number.isInteger(minutes) ? minutes * 60 : null)
    if (typeof duration === 'number' && Number.isInteger(duration) && duration >= 1 && duration <= 43_200) {
      return { kind, phase, seconds: duration }
    }
  }
  if (kind === 'start' && typeof action.preset === 'string') {
    const preset = /^(focus)-(25|50)$|^(break)-(5|10)$/.exec(action.preset)
    if (preset) return { kind, phase: preset[1] ? 'focus' : 'break', seconds: Number(preset[2] ?? preset[4]) * 60 }
  }
  if (kind === 'pause' || kind === 'resume' || kind === 'reset') return { kind }
  if (kind === 'add-task' && typeof text === 'string' && text.trim().length > 0 && text.trim().length <= 100) {
    return { kind, text: text.trim() }
  }
  if (typeof id === 'string' && /^[a-f0-9-]{36}$/.test(id)) {
    if (kind === 'set-task' && typeof done === 'boolean') return { kind, id, done }
    if (kind === 'remove-task') return { kind, id }
  }
  return null
}

function pause(timer: StudyTimer, now: number): StudyTimer {
  return { ...timer, remainingMs: Math.max(0, (timer.endsAt ?? now) - now), endsAt: null }
}

export function updateStudy(state: StudyState, action: StudyAction, now: number): StudyState | string {
  const { timer } = state
  switch (action.kind) {
    case 'configure': {
      if (!state.enabled && action.setting !== 'enabled') return 'Enable study mode first.'
      if (state[action.setting] === action.enabled) return state
      const next = { ...state, [action.setting]: action.enabled }
      if ((!next.enabled || !next.timerEnabled) && timer?.endsAt) next.timer = pause(timer, now)
      return next
    }
    case 'add-task':
    case 'remove-task':
    case 'set-task': {
      if (!state.enabled || !state.tasksEnabled) return 'The study checklist is off.'
      if (action.kind === 'add-task') {
        if (state.tasks.length >= 25) return 'The checklist already has 25 tasks.'
        return { ...state, tasks: [...state.tasks, { id: randomUUID(), text: action.text, done: false }] }
      }
      const task = state.tasks.find((entry) => entry.id === action.id)
      if (!task) return state
      const tasks = action.kind === 'remove-task' ? state.tasks.filter((entry) => entry !== task) :
        state.tasks.map((entry) => entry === task ? { ...entry, done: action.done } : entry)
      return { ...state, tasks }
    }
    default: {
      if (!state.enabled || !state.timerEnabled) return 'The study timer is off.'
      if (action.kind === 'start') {
        const remaining = timer && (timer.endsAt === null ? timer.remainingMs : timer.endsAt - now)
        if (remaining && remaining > 0) return 'Reset the current timer before starting a new one.'
        const { phase, seconds } = action
        const remainingMs = seconds * 1000
        const recent = (state.recentDurations ?? []).filter((entry) => entry.phase !== phase || entry.seconds !== seconds)
        return { ...state, recentDurations: [{ phase, seconds }, ...recent].slice(0, 6),
          timer: { phase, remainingMs, endsAt: now + remainingMs } }
      }
      if (!timer) return state
      if (action.kind === 'reset') return { ...state, timer: null }
      if (action.kind === 'pause' && timer.endsAt !== null) return { ...state, timer: pause(timer, now) }
      if (action.kind === 'resume' && timer.endsAt === null && timer.remainingMs > 0) {
        return { ...state, timer: { ...timer, endsAt: now + timer.remainingMs } }
      }
      return state
    }
  }
}
