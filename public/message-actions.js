class ChatMessageActions {
  constructor({ send, displayMessage, focusComposer, currentAuthor }) {
    this.send = send
    this.displayMessage = displayMessage
    this.focusComposer = focusComposer
    this.currentAuthor = currentAuthor
    this.entries = new Map()
    this.nodes = new Map()
    this.menu = document.getElementById('message-actions')
    this.reactButton = document.getElementById('react-message')
    this.deleteButton = document.getElementById('delete-message')
    this.picker = document.getElementById('message-reaction-picker')
    this.replyPanel = document.getElementById('composer-reply')
    this.replyContent = document.getElementById('composer-reply-content')

    for (const emoji of ['👍', '❤️', '😂', '😮', '😢', '🙌', '🔥', '🎉']) {
      const option = this.button(emoji, `React ${emoji}`)
      option.addEventListener('click', () => this.react(this.selectedId, emoji))
      this.picker.append(option)
    }
    this.reactButton.addEventListener('click', () => {
      this.picker.hidden = !this.picker.hidden
      this.reactButton.setAttribute('aria-expanded', String(!this.picker.hidden))
      this.placeMenu()
      if (!this.picker.hidden) this.picker.firstElementChild.focus()
    })
    document.getElementById('reply-message').addEventListener('click', () => {
      const id = this.selectedId
      this.closeMenu()
      if (!this.entries.has(id)) return
      this.replyTo = id
      this.renderQuote(this.replyContent, id)
      this.replyPanel.hidden = false
      this.focusComposer()
    })
    this.deleteButton.addEventListener('click', () => {
      if (this.selectedId && confirm('Delete this message for everyone in the room?')) {
        this.send({ type: 'delete-message', id: this.selectedId })
        this.closeMenu()
      }
    })
    document.getElementById('cancel-reply').addEventListener('click', () => {
      this.cancelReply()
      this.focusComposer()
    })
    document.addEventListener('click', (event) => {
      if (!this.menu.hidden && !this.menu.contains(event.target) && !this.anchor?.contains(event.target)) this.closeMenu()
    })
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && !this.menu.hidden) {
        event.preventDefault()
        this.closeMenu(true)
      }
    })
    window.addEventListener('resize', () => this.closeMenu())
  }

  button(text, label) {
    const button = document.createElement('button')
    button.className = 'btn btn-ghost'
    button.type = 'button'
    button.textContent = text
    if (label) button.setAttribute('aria-label', label)
    return button
  }

  addHistory(entries) {
    for (const entry of entries) this.entries.set(entry.id, entry)
  }

  decorate(message, wrapper, meta, bubble, isOwn) {
    if (!message.id) return
    this.entries.set(message.id, message)
    const menuButton = this.button('⋯', 'Message actions')
    menuButton.classList.add('message-more')
    menuButton.setAttribute('aria-expanded', 'false')
    menuButton.setAttribute('aria-controls', this.menu.id)
    menuButton.addEventListener('click', () => {
      if (this.anchor === menuButton) { this.closeMenu(); return }
      this.closeMenu()
      this.anchor = menuButton
      this.selectedId = message.id
      this.deleteButton.hidden = !isOwn
      this.menu.hidden = false
      menuButton.setAttribute('aria-expanded', 'true')
      this.placeMenu()
      this.reactButton.focus()
    })
    meta.append(menuButton)

    let quote
    if (message.replyTo) {
      quote = this.button('', 'Go to original message')
      quote.className = 'message-quote'
      quote.addEventListener('click', () => this.jumpTo(message.replyTo))
      this.renderQuote(quote, message.replyTo)
      bubble.prepend(quote)
    }
    const reactions = document.createElement('div')
    reactions.className = 'message-reactions'
    reactions.setAttribute('aria-label', 'Reactions')
    wrapper.append(reactions)
    this.nodes.set(message.id, { wrapper, quote, reactions })
    this.updateReactions(message.id, message.reactions ?? [])
  }

  react(id, emoji) {
    if (id && this.send({ type: 'react-to-message', id, emoji })) this.closeMenu(true)
  }

  updateReactions(id, reactions) {
    const entry = this.entries.get(id)
    if (!entry) return
    entry.reactions = reactions
    const node = this.nodes.get(id)
    if (!node) return
    const groups = new Map()
    for (const { emoji, authorId } of reactions) {
      if (!groups.has(emoji)) groups.set(emoji, new Set())
      groups.get(emoji).add(authorId)
    }
    const buttons = [...groups].map(([emoji, authors]) => {
      const button = this.button(`${emoji} ${authors.size}`, `${emoji} ${authors.size} reactions`)
      button.setAttribute('aria-pressed', String(authors.has(this.currentAuthor())))
      button.addEventListener('click', () => this.react(id, emoji))
      return button
    })
    node.reactions.replaceChildren(...buttons)
  }

  renderQuote(container, id) {
    const original = this.entries.get(id)
    const name = document.createElement('strong')
    name.textContent = original?.username ?? 'Original message unavailable'
    const text = document.createElement('span')
    text.textContent = original ? String(this.displayMessage(original.payload)).replace(/\s+/g, ' ').slice(0, 180) : ''
    container.replaceChildren(name, text)
    if (container.tagName === 'BUTTON') container.disabled = !original
  }

  jumpTo(id) {
    const wrapper = this.nodes.get(id)?.wrapper
    if (!wrapper) return
    wrapper.scrollIntoView({ block: 'center' })
    wrapper.tabIndex = -1
    wrapper.focus({ preventScroll: true })
    wrapper.classList.add('quoted-target')
    setTimeout(() => wrapper.classList.remove('quoted-target'), 1800)
  }

  cancelReply() {
    this.replyTo = undefined
    this.replyPanel.hidden = true
    this.replyContent.replaceChildren()
  }

  remove(id) {
    this.entries.delete(id)
    this.nodes.get(id)?.wrapper.remove()
    this.nodes.delete(id)
    if (this.replyTo === id) this.cancelReply()
    if (this.selectedId === id) this.closeMenu()
    for (const [messageId, node] of this.nodes) {
      if (node.quote && this.entries.get(messageId)?.replyTo === id) this.renderQuote(node.quote, id)
    }
  }

  reset() {
    this.closeMenu()
    this.cancelReply()
    this.nodes.clear()
    this.entries.clear()
  }

  closeMenu(restoreFocus = false) {
    this.menu.hidden = this.picker.hidden = true
    this.reactButton.setAttribute('aria-expanded', 'false')
    this.anchor?.setAttribute('aria-expanded', 'false')
    if (restoreFocus) this.anchor?.focus()
    this.anchor = this.selectedId = undefined
  }

  placeMenu() {
    const bounds = this.anchor.getBoundingClientRect()
    const x = Math.max(8, Math.min(bounds.left, window.innerWidth - this.menu.offsetWidth - 8))
    const y = bounds.bottom + this.menu.offsetHeight + 8 <= window.innerHeight
      ? bounds.bottom + 4 : Math.max(8, bounds.top - this.menu.offsetHeight - 4)
    this.menu.style.left = `${x}px`
    this.menu.style.top = `${y}px`
  }
}
