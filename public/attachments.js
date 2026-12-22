class ChatAttachments {
  constructor({ canPaste, busyChanged }) {
    this.busyChanged = busyChanged
    this.input = document.getElementById('attachment-file')
    this.draft = document.getElementById('attachment-draft')
    this.list = document.getElementById('attachment-list')
    this.files = []
    this.status = document.getElementById('attachment-status')
    document.getElementById('attach-btn').addEventListener('click', () => this.input.click())
    this.input.addEventListener('change', () => {
      this.stage(Array.from(this.input.files))
      this.input.value = ''
    })
    document.addEventListener('paste', (event) => {
      if (!canPaste() || this.busy || !event.clipboardData) return
      const { files, items } = event.clipboardData
      const isMedia = (type) => /^(?:image|video)\//.test(type)
      const pasted = Array.from(files ?? []).filter((file) => isMedia(file.type))
      const batch = pasted.length ? pasted : Array.from(items ?? [])
        .filter((item) => item.kind === 'file' && isMedia(item.type)).map((item) => item.getAsFile()).filter(Boolean)
      if (!batch.length) return
      event.preventDefault()
      this.stage(batch)
    })
  }

  get busy() { return Boolean(this.controller) }

  stage(files) {
    if (this.busy || !files.length) return
    const total = [...this.files.map(({ file }) => file), ...files]
    if (total.length > 8 || total.some((file) => !file.size) || total.reduce((sum, file) => sum + file.size, 0) > 40 * 1024 * 1024) {
      this.showStatus('Choose up to eight files and 40 MB total per message.')
      return
    }
    this.files.push(...files.map((file) => ({ file, preview: file.type.startsWith('image/') &&
      typeof URL.createObjectURL === 'function' ? URL.createObjectURL(file) : undefined })))
    this.showStatus('')
    this.renderDraft()
  }

  renderDraft() {
    const rows = this.files.map((entry) => {
      const row = document.createElement('li')
      if (entry.preview) {
        const img = document.createElement('img')
        img.src = entry.preview
        img.alt = ''
        row.append(img)
      }
      const name = document.createElement('span')
      name.className = 'attachment-name'
      name.textContent = entry.file.name || (entry.file.type.startsWith('video/') ? 'Pasted video' : 'Pasted photo')
      const remove = document.createElement('button')
      remove.type = 'button'
      remove.className = 'btn btn-ghost'
      remove.textContent = '×'
      remove.disabled = this.busy
      remove.setAttribute('aria-label', `Remove ${name.textContent}`)
      remove.addEventListener('click', () => {
        if (entry.preview) URL.revokeObjectURL(entry.preview)
        this.files = this.files.filter((file) => file !== entry)
        this.showStatus('')
        this.renderDraft()
      })
      row.append(name, remove)
      return row
    })
    this.list.replaceChildren(...rows)
    this.draft.hidden = !rows.length
  }

  showStatus(text) {
    this.status.textContent = text
    this.status.hidden = !text
  }

  reset() {
    if (this.controller) {
      this.controller.abort()
      this.controller = null
      this.busyChanged(false)
    }
    for (const { preview } of this.files) if (preview) URL.revokeObjectURL(preview)
    this.files = []
    this.renderDraft()
    this.showStatus('')
  }

  async send(room, userId, caption, replyTo) {
    if (!this.files.length || this.busy) return false
    if (caption.length > 500) {
      this.showStatus('Use a caption of up to 500 characters.')
      return false
    }
    const controller = new AbortController()
    this.controller = controller
    this.busyChanged(true)
    this.renderDraft()
    this.showStatus('Uploading…')
    try {
      const headers = { 'Content-Type': 'application/octet-stream', 'X-Chat-Caption': encodeURIComponent(caption) }
      const files = this.files.map(({ file }) => file)
      headers['X-Chat-File-Sizes'] = files.map((file) => file.size).join(',')
      if (replyTo) headers['X-Chat-Reply-To'] = replyTo
      const response = await fetch(`/api/media/${encodeURIComponent(room)}/${encodeURIComponent(userId)}`, {
        method: 'POST', headers, body: files.length === 1 ? files[0] : new Blob(files), signal: controller.signal,
      })
      if (this.controller !== controller) return false
      if (!response.ok) {
        const error = await response.json().catch(() => null)
        if (this.controller === controller) this.showStatus(error?.error ?? 'Could not send this file. Try again.')
        return false
      }
      this.controller = null
      this.reset()
      this.busyChanged(false)
      return true
    } catch {
      if (this.controller === controller) this.showStatus('Could not send this file. Try again.')
      return false
    } finally {
      if (this.controller === controller) {
        this.controller = null
        this.busyChanged(false)
        this.renderDraft()
      }
    }
  }
}

class ProfilePhoto {
  constructor({ current, update, getSession }) {
    this.current = current
    this.update = update
    this.getSession = getSession
    this.input = document.getElementById('profile-photo-file')
    this.preview = document.getElementById('profile-photo-preview')
    this.choose = document.getElementById('choose-profile-photo')
    this.remove = document.getElementById('remove-profile-photo')
    this.status = document.getElementById('profile-photo-status')
    this.choose.addEventListener('click', () => this.input.click())
    this.input.addEventListener('change', () => {
      const file = this.input.files[0]
      this.input.value = ''
      if (file) void this.change(file)
    })
    this.remove.addEventListener('click', () => { void this.change() })
  }

  render() {
    const avatar = this.current()?.avatar
    this.preview.hidden = this.remove.hidden = !avatar
    if (avatar) this.preview.src = `/api/auth/avatar/${encodeURIComponent(avatar.id)}`
    else this.preview.removeAttribute('src')
    this.choose.disabled = this.remove.disabled = Boolean(this.busy)
  }

  async refresh() {
    const current = this.current()
    try {
      const account = await this.getSession()
      if (!this.busy && account && account.id === current?.id && current === this.current()) {
        this.update(account)
        this.render()
      }
    } catch { /* Continue to show the last known photo. */ }
  }

  showStatus(text) {
    this.status.textContent = text
    this.status.hidden = !text
  }

  async change(file) {
    const accountId = this.current()?.id
    if (!accountId || this.busy) return
    if (file && (!file.size || file.size > 5 * 1024 * 1024)) {
      this.showStatus('Choose a photo up to 5 MB.')
      return
    }
    this.busy = true
    this.render()
    this.showStatus(file ? 'Uploading…' : 'Removing…')
    try {
      const response = await fetch('/api/auth/avatar', file ? {
        method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: file,
      } : { method: 'DELETE' })
      const result = await response.json().catch(() => null)
      if (this.current()?.id !== accountId) return
      if (!response.ok || !result?.account) throw new Error(result?.error ?? 'Could not change your profile photo.')
      this.update(result.account)
      this.showStatus(file ? 'Profile photo saved.' : 'Profile photo removed.')
    } catch (error) {
      if (this.current()?.id === accountId) this.showStatus(error.message || 'Could not change your profile photo.')
    } finally {
      this.busy = false
      this.render()
    }
  }
}
