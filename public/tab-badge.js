class ChatTabBadge {
  constructor() {
    this.unread = new Map()
    this.seen = new Set()
    this.title = document.title
    this.icon = document.getElementById('tab-icon')
    this.canvas = document.createElement('canvas')
    this.canvas.width = this.canvas.height = 32
    this.context = this.canvas.getContext('2d')
    this.render()
  }

  remember(id) {
    if (!id || this.seen.has(id)) return false
    this.seen.add(id)
    if (this.seen.size > 2048) this.seen.delete(this.seen.values().next().value)
    return true
  }

  receive(room, id, ignore) {
    if (!this.remember(id) || ignore) return
    if (!this.unread.has(room)) this.unread.set(room, new Set())
    this.unread.get(room).add(id)
    this.render()
  }

  roomCount(room) {
    return this.unread.get(room)?.size ?? 0
  }

  remove(room, id) {
    const messages = this.unread.get(room)
    if (!messages?.delete(id)) return
    if (!messages.size) this.unread.delete(room)
    this.render()
  }

  viewRoom(room) {
    if (this.unread.delete(room)) this.render()
  }

  clear() {
    this.unread.clear()
    this.seen.clear()
    this.render()
  }

  render() {
    const count = [...this.unread.values()].reduce((sum, messages) => sum + messages.size, 0)
    this.onChange?.()
    if (count === this.count) return
    this.count = count
    const label = count > 99 ? '99+' : String(count)
    document.title = count ? `(${label}) ${this.title}` : this.title

    const ctx = this.context
    if (!ctx) return
    ctx.clearRect(0, 0, 32, 32)
    ctx.fillStyle = '#6558db'
    ctx.beginPath()
    ctx.arc(16, 16, 15, 0, Math.PI * 2)
    ctx.fill()
    ctx.fillStyle = '#fff'
    ctx.beginPath()
    ctx.ellipse(15.5, 14.5, 9.5, 6.5, 0, 0, Math.PI * 2)
    ctx.fill()
    ctx.beginPath()
    ctx.moveTo(9, 17)
    ctx.lineTo(8, 24)
    ctx.lineTo(15, 20)
    ctx.fill()

    if (count) {
      ctx.fillStyle = '#ca243b'
      ctx.beginPath()
      ctx.arc(22, 10, 9.5, 0, Math.PI * 2)
      ctx.fill()
      ctx.fillStyle = '#fff'
      ctx.font = `bold ${label.length === 3 ? 8 : 10}px sans-serif`
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText(label, 22, 10.5)
    }
    this.icon.href = this.canvas.toDataURL('image/png')
  }
}
