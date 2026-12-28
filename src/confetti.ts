const COLORS = ['#ff7a5c', '#ffc93d', '#5cc8b0', '#5aa9e6', '#e58aa0', '#8f8fc9', '#ffffff']
const GRAVITY = 900
/** Freno del aire, por segundo. */
const DRAG = 1.9

interface Piece {
  x: number
  y: number
  vx: number
  vy: number
  size: number
  color: string
  round: boolean
  angle: number
  spin: number
  /** Fase del revoloteo, que estrecha el papel como si girase en 3D. */
  flip: number
  life: number
}

/** Confeti en un lienzo 2D por encima de todo. Solo trabaja mientras quedan papelitos. */
export class Confetti {
  private readonly canvas: HTMLCanvasElement
  private readonly context: CanvasRenderingContext2D
  private readonly calm = matchMedia('(prefers-reduced-motion: reduce)')
  private pieces: Piece[] = []
  private frame = 0
  private last = 0

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas
    this.context = canvas.getContext('2d')!
  }

  /** Estallido desde un punto de la pantalla. */
  burst(x: number, y: number, count: number) {
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * Math.PI * 2
      const speed = 150 + Math.random() * 650
      this.add(x, y, Math.cos(angle) * speed, Math.sin(angle) * speed - 260)
    }
  }

  /** Dos cañones desde las esquinas de abajo y una lluvia desde arriba. */
  rain(count: number) {
    for (let i = 0; i < count; i++) {
      if (i % 2) {
        this.add(Math.random() * innerWidth, -20 - Math.random() * innerHeight * 0.7, 0, 100 + Math.random() * 120)
        continue
      }
      const side = i % 4 ? 1 : -1
      const up = innerHeight * (1.1 + Math.random() * 1.3)
      this.add(side < 0 ? 0 : innerWidth, innerHeight, -side * (80 + Math.random() * innerWidth * 1.3), -up)
    }
  }

  clear() {
    this.pieces = []
    cancelAnimationFrame(this.frame)
    this.frame = 0
    this.context.clearRect(0, 0, this.canvas.width, this.canvas.height)
  }

  private add(x: number, y: number, vx: number, vy: number) {
    if (this.calm.matches) return
    this.pieces.push({
      x, y, vx, vy,
      size: 7 + Math.random() * 6,
      color: COLORS[Math.floor(Math.random() * COLORS.length)],
      round: Math.random() < 0.3,
      angle: Math.random() * Math.PI,
      spin: (Math.random() - 0.5) * 9,
      flip: Math.random() * Math.PI * 2,
      life: 4.5,
    })
    if (this.frame) return
    const ratio = Math.min(devicePixelRatio, 2)
    this.canvas.width = innerWidth * ratio
    this.canvas.height = innerHeight * ratio
    this.context.scale(ratio, ratio)
    this.last = performance.now()
    this.frame = requestAnimationFrame(this.draw)
  }

  private readonly draw = (now: number) => {
    const dt = Math.min(0.05, Math.max(0, now - this.last) / 1000)
    this.last = now
    const { context } = this
    context.clearRect(0, 0, innerWidth, innerHeight)
    const slow = Math.exp(-DRAG * dt)
    for (const piece of this.pieces) {
      piece.vx *= slow
      piece.vy = piece.vy * slow + GRAVITY * dt * 0.6
      piece.flip += dt * 9
      piece.x += (piece.vx + Math.sin(piece.flip * 0.5) * 35) * dt
      piece.y += piece.vy * dt
      piece.angle += piece.spin * dt
      piece.life -= dt
      context.save()
      context.globalAlpha = Math.max(0, Math.min(1, piece.life * 2))
      context.translate(piece.x, piece.y)
      context.rotate(piece.angle)
      context.scale(1, Math.cos(piece.flip))
      context.fillStyle = piece.color
      context.beginPath()
      if (piece.round) context.arc(0, 0, piece.size / 2, 0, Math.PI * 2)
      else context.rect(-piece.size / 2, -piece.size / 3, piece.size, piece.size / 1.5)
      context.fill()
      context.restore()
    }
    this.pieces = this.pieces.filter((piece) => piece.life > 0 && piece.y < innerHeight + 30)
    this.frame = this.pieces.length ? requestAnimationFrame(this.draw) : 0
  }
}
