class StudyPanel {
  constructor(send) {
    this.send = send
    this.state = null
    this.taskVersion = ''
    this.get = (name) => document.getElementById(`study-${name}`)
    this.settings = [...document.querySelectorAll('[data-study-setting]')]
    this.fullscreen = this.get('fullscreen')
    this.preset = this.get('preset')

    for (const input of this.settings) {
      input.addEventListener('change', () => {
        if (!this.send({ kind: 'configure', setting: input.dataset.studySetting, enabled: input.checked })) {
          this.showError('Reconnect to change study settings.')
        }
      })
    }
    for (const kind of ['pause', 'resume', 'reset']) {
      this.get(kind).addEventListener('click', () => this.send({ kind }))
    }
    this.get('start').addEventListener('click', () => this.send({ kind: 'start', preset: this.preset.value }))
    this.preset.addEventListener('change', () => this.renderTimer())
    this.get('expand').addEventListener('click', () => {
      this.fullscreen.showModal()
      if (this.fullscreen.requestFullscreen) void this.fullscreen.requestFullscreen().catch(() => {})
    })
    this.fullscreen.addEventListener('close', () => {
      if (document.fullscreenElement === this.fullscreen) void document.exitFullscreen().catch(() => {})
    })
    document.addEventListener('fullscreenchange', () => {
      const active = document.fullscreenElement === this.fullscreen
      if (this.nativeFullscreen && !active && this.fullscreen.open) this.fullscreen.close()
      this.nativeFullscreen = active
    })
    this.get('task-form').addEventListener('submit', (event) => {
      event.preventDefault()
      const input = this.get('task-input')
      const text = input.value.trim()
      if (text && this.send({ kind: 'add-task', text })) input.value = ''
    })
  }

  sync(state, serverTime) {
    this.state = state ?? null
    this.serverTime = serverTime
    this.receivedAt = performance.now()
    this.get('settings-status').textContent = ''
    this.renderSettings()
    const showTimer = Boolean(state?.enabled && state.timerEnabled)
    const showTasks = Boolean(state?.enabled && state.tasksEnabled)
    this.get('panel').hidden = !showTimer && !showTasks
    this.get('timer').hidden = !showTimer
    this.get('tasks').hidden = !showTasks
    if (!showTimer && this.fullscreen.open) this.fullscreen.close()
    if (!state) {
      this.get('tasks').open = false
      this.get('task-input').value = ''
    }
    clearInterval(this.interval)
    if (showTimer && this.renderTimer()) this.interval = setInterval(() => this.renderTimer(), 250)
    this.renderTasks(state?.tasks ?? [])
  }

  renderSettings() {
    this.get('settings').hidden = !this.state
    this.get('feature-settings').hidden = !this.state?.enabled
    for (const input of this.settings) input.checked = Boolean(this.state?.[input.dataset.studySetting])
  }

  showError(message) {
    this.renderSettings()
    this.renderTasks(this.state?.tasks ?? [], true)
    this.get('settings-status').textContent = message
  }

  renderTimer() {
    const timer = this.state?.timer
    const estimatedNow = this.serverTime + performance.now() - this.receivedAt
    const ms = timer ? (timer.endsAt === null ? timer.remainingMs : timer.endsAt - estimatedNow) :
      Number(this.preset.value.split('-')[1]) * 60_000
    const seconds = Math.max(0, Math.ceil(ms / 1000))
    const display = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
    const running = Boolean(timer?.endsAt && seconds > 0)
    const paused = Boolean(timer && timer.endsAt === null && seconds > 0)
    const phase = timer ? `${timer.phase === 'focus' ? 'Focus' : 'Break'}${seconds === 0 ? ' complete' : paused ? ' paused' : ''}` : 'Ready'
    for (const name of ['clock', 'fullscreen-clock']) {
      const clock = this.get(name)
      if (clock.textContent !== display) clock.textContent = display
    }
    for (const name of ['phase', 'fullscreen-phase']) {
      const label = this.get(name)
      if (label.textContent !== phase) label.textContent = phase
    }
    this.preset.hidden = this.get('start').hidden = running || paused
    this.get('pause').hidden = !running
    this.get('resume').hidden = !paused
    this.get('reset').hidden = !timer
    if (!running) clearInterval(this.interval)
    return running
  }

  renderTasks(tasks, force = false) {
    const version = JSON.stringify(tasks)
    if (!force && version === this.taskVersion) return
    this.taskVersion = version
    this.get('task-summary').textContent = `Study checklist (${tasks.filter((task) => task.done).length}/${tasks.length})`
    const rows = tasks.map((task) => {
      const row = document.createElement('li')
      const label = document.createElement('label')
      const checkbox = document.createElement('input')
      checkbox.type = 'checkbox'
      checkbox.checked = task.done
      checkbox.addEventListener('change', () => this.send({ kind: 'set-task', id: task.id, done: checkbox.checked }))
      const text = document.createElement('span')
      text.textContent = task.text
      label.append(checkbox, text)
      const remove = document.createElement('button')
      remove.type = 'button'
      remove.className = 'btn btn-ghost'
      remove.textContent = 'Remove'
      remove.setAttribute('aria-label', `Remove ${task.text}`)
      remove.addEventListener('click', () => this.send({ kind: 'remove-task', id: task.id }))
      row.append(label, remove)
      return row
    })
    this.get('task-list').replaceChildren(...rows)
  }
}
