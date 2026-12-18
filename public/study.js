class StudyPanel {
  constructor(send, reply, typing, reading) {
    this.send = send
    this.state = null
    this.taskVersion = ''
    this.get = (name) => document.getElementById(`study-${name}`)
    this.settings = [...document.querySelectorAll('[data-study-setting]')]
    this.fullscreen = this.get('fullscreen')
    this.mode = this.get('mode')
    this.minutes = this.get('minutes')
    this.durations = { focus: 25, break: 5 }
    this.dnd = false
    this.preview = this.get('preview')
    this.previewMessages = this.get('preview-messages')
    this.replyInput = this.get('reply')
    this.dndButton = this.get('dnd')

    for (const input of this.settings) {
      input.addEventListener('change', () => {
        if (!this.action({ kind: 'configure', setting: input.dataset.studySetting, enabled: input.checked })) {
          this.showError('Reconnect to change study settings.')
        }
      })
    }
    for (const kind of ['pause', 'resume', 'reset']) {
      this.get(kind).addEventListener('click', () => this.action({ kind }))
    }
    this.get('timer-form').addEventListener('submit', (event) => {
      event.preventDefault()
      if (this.minutes.checkValidity()) this.action({ kind: 'start', phase: this.mode.value, minutes: this.minutes.valueAsNumber })
    })
    this.mode.addEventListener('change', () => {
      this.minutes.value = this.durations[this.mode.value]
      this.renderTimer()
    })
    this.minutes.addEventListener('input', () => {
      if (this.minutes.checkValidity()) this.durations[this.mode.value] = this.minutes.valueAsNumber
      this.renderTimer()
    })
    this.get('expand').addEventListener('click', () => {
      this.preview.hidden = this.dnd
      this.fullscreen.showModal()
      if (this.fullscreen.requestFullscreen) void this.fullscreen.requestFullscreen().catch(() => {})
    })
    this.fullscreen.addEventListener('close', () => {
      this.clearPreviews()
      this.replyInput.value = ''
      typing('')
      reading()
      if (document.fullscreenElement === this.fullscreen) void document.exitFullscreen().catch(() => {})
    })
    document.addEventListener('fullscreenchange', () => {
      const active = document.fullscreenElement === this.fullscreen
      if (this.nativeFullscreen && !active && this.fullscreen.open) this.fullscreen.close()
      this.nativeFullscreen = active
    })
    this.get('preview-close').addEventListener('click', () => {
      this.preview.hidden = true
      this.clearPreviews()
      typing('')
      this.dndButton.focus()
    })
    this.dndButton.addEventListener('click', () => {
      if (!this.setDnd(!this.dnd)) return
      if (this.dnd) {
        this.clearPreviews()
        typing('')
      }
      this.preview.hidden = this.dnd
    })
    this.get('reply-form').addEventListener('submit', (event) => {
      event.preventDefault()
      const text = this.replyInput.value.trim()
      if (!this.dnd && text && reply(text)) this.replyInput.value = ''
    })
    this.replyInput.addEventListener('input', () => typing(this.replyInput.value))
    this.previewMessages.addEventListener('scroll', reading, { passive: true })
    this.get('task-form').addEventListener('submit', (event) => {
      event.preventDefault()
      const input = this.get('task-input')
      const text = input.value.trim()
      if (text && this.action({ kind: 'add-task', text })) input.value = ''
    })
  }

  action(action) {
    return this.send({ type: 'study', action })
  }

  setDnd(active) {
    if (active && !this.send({ type: 'study-dnd', active })) return false
    if (!active && this.dnd) this.send({ type: 'study-dnd', active })
    this.dnd = active
    this.dndButton.setAttribute('aria-pressed', String(active))
    this.dndButton.textContent = active ? 'DND on' : 'DND'
    return true
  }

  clearPreviews() {
    this.previewMessages.replaceChildren()
  }

  previewViewport() {
    return this.fullscreen.open && !this.preview.hidden && !this.dnd ? this.previewMessages : null
  }

  addPreview(message, text, isOwn) {
    if (!this.fullscreen.open || this.dnd) return
    const row = document.createElement('div')
    row.className = 'study-preview-message'
    if (message.id) {
      row.dataset.messageId = message.id
      if (!isOwn && message.receipt !== 'read') row.dataset.unread = ''
    }
    const name = document.createElement('strong')
    name.textContent = `${message.username}: `
    row.append(name, String(text).slice(0, 250))
    this.previewMessages.append(row)
    while (this.previewMessages.childElementCount > 4) this.previewMessages.firstElementChild.remove()
    this.preview.hidden = false
    this.previewMessages.scrollTop = this.previewMessages.scrollHeight
  }

  showFinished(message) {
    for (const id of ['finished', 'fullscreen-finished']) {
      const status = this.get(id)
      status.textContent = message
      status.hidden = !message
    }
  }

  finish(phase) {
    clearTimeout(this.finishedTimeout)
    this.showFinished(phase === 'break' ? 'Break timer finished' : 'Focus timer finished')
    this.finishedTimeout = setTimeout(() => this.showFinished(''), 8000)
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
    if (!showTimer) {
      this.setDnd(false)
      if (this.fullscreen.open) this.fullscreen.close()
    }
    if (!showTimer || (state.timer?.endsAt && state.timer.endsAt > serverTime)) {
      clearTimeout(this.finishedTimeout)
      this.showFinished('')
    }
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
      this.durations[this.mode.value] * 60_000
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
    this.get('timer-form').hidden = running || paused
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
      checkbox.addEventListener('change', () => this.action({ kind: 'set-task', id: task.id, done: checkbox.checked }))
      const text = document.createElement('span')
      text.textContent = task.text
      label.append(checkbox, text)
      const remove = document.createElement('button')
      remove.type = 'button'
      remove.className = 'btn btn-ghost'
      remove.textContent = 'Remove'
      remove.setAttribute('aria-label', `Remove ${task.text}`)
      remove.addEventListener('click', () => this.action({ kind: 'remove-task', id: task.id }))
      row.append(label, remove)
      return row
    })
    this.get('task-list').replaceChildren(...rows)
  }
}
