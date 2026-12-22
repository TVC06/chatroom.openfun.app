class ChatAttachments {
  constructor({ canPaste, busyChanged }) {
    this.busyChanged = busyChanged
    this.input = document.getElementById('attachment-file')
    this.draft = document.getElementById('attachment-draft')
    this.thumbnail = document.getElementById('attachment-thumbnail')
    this.name = document.getElementById('attachment-name')
    this.status = document.getElementById('attachment-status')
    document.getElementById('attach-btn').addEventListener('click', () => this.input.click())
    this.input.addEventListener('change', () => {
      if (this.input.files[0]) this.stage(this.input.files[0])
      this.input.value = ''
    })
    document.getElementById('remove-attachment').addEventListener('click', () => this.reset())
    document.addEventListener('paste', (event) => {
      if (!canPaste() || this.busy || !event.clipboardData) return
      const { files, items } = event.clipboardData
      const photo = Array.from(files ?? []).find((file) => file.type.startsWith('image/')) ??
        Array.from(items ?? []).find((item) => item.kind === 'file' && item.type.startsWith('image/'))?.getAsFile()
      if (!photo) return
      event.preventDefault()
      this.stage(photo)
    })
  }

  get busy() { return Boolean(this.controller) }

  stage(file) {
    if (this.busy) return
    if (!file.size || file.size > 40 * 1024 * 1024) {
      this.showStatus('Choose a file up to 40 MB.')
      return
    }
    this.reset()
    this.file = file
    this.name.textContent = file.name || 'Pasted photo'
    if (file.type.startsWith('image/') && typeof URL.createObjectURL === 'function') {
      this.preview = URL.createObjectURL(file)
      this.thumbnail.src = this.preview
      this.thumbnail.hidden = false
    }
    this.draft.hidden = false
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
    if (this.preview) URL.revokeObjectURL(this.preview)
    this.preview = null
    this.file = null
    this.thumbnail.removeAttribute('src')
    this.thumbnail.hidden = this.draft.hidden = true
    this.showStatus('')
  }

  async send(room, userId, caption, replyTo) {
    if (!this.file || this.busy) return false
    if (caption.length > 500) {
      this.showStatus('Use a caption of up to 500 characters.')
      return false
    }
    const controller = new AbortController()
    this.controller = controller
    this.busyChanged(true)
    this.showStatus('Uploading…')
    try {
      const headers = { 'Content-Type': 'application/octet-stream', 'X-Chat-Caption': encodeURIComponent(caption) }
      if (replyTo) headers['X-Chat-Reply-To'] = replyTo
      const response = await fetch(`/api/media/${encodeURIComponent(room)}/${encodeURIComponent(userId)}`, {
        method: 'POST', headers, body: this.file, signal: controller.signal,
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
      }
    }
  }
}
