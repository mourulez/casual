import { Quaternion, Vector2, Vector3 } from 'three'
import type { Object3D } from 'three'

const TAP_DISTANCE = 10
const TAP_TIME = 400
/** Lo que hay que mantener el dedo quieto para despegar, y para volver a dar gas en el aire. */
const HOLD_TIME = 170
const BOOST_TIME = 100
/** Con el dedo ya mantenido hay que moverlo un poco más para que cuente como arrastrar. */
const HOLD_SLACK = 18
/** En el aire la forma pesa: sigue al dedo con retraso, no pasa de esta velocidad y conserva el impulso. */
const HEAVY_SPEED = 2.1
const HEAVY_LAG = 0.7
const X = new Vector3(1, 0, 0)
const Y = new Vector3(0, 1, 0)

/** Arrastrar gira el objeto (con inercia); un toque corto avisa con su posición en pantalla. */
export class Controls {
  private readonly target: Object3D
  private readonly spin = { x: 0, y: 0 }
  private pointer: number | null = null
  private dragging = false
  private pressed = 0
  /** Si dejar el dedo quieto sirve de algo en este nivel. */
  holdable = false
  /** El robot va por el aire. */
  heavy = false
  private holding = false
  /** Giro que el dedo ha pedido y la forma aún no ha dado. */
  private readonly pending = new Vector2()
  private readonly onHold: (on: boolean) => void

  constructor(element: HTMLElement, target: Object3D, onTap: (x: number, y: number) => void, onHold: (on: boolean) => void) {
    this.target = target
    this.onHold = onHold
    let start = { x: 0, y: 0, time: 0 }
    let last = { x: 0, y: 0, time: 0 }

    element.addEventListener('pointerdown', (e) => {
      if (this.pointer !== null) return
      this.pointer = e.pointerId
      element.setPointerCapture(e.pointerId)
      this.dragging = false
      if (!this.heavy) this.spin.x = this.spin.y = 0
      this.pending.set(0, 0)
      this.pressed = performance.now()
      start = last = { x: e.clientX, y: e.clientY, time: e.timeStamp }
    })
    element.addEventListener('pointermove', (e) => {
      if (e.pointerId !== this.pointer) return
      if (!this.dragging && Math.hypot(e.clientX - start.x, e.clientY - start.y) < (this.holding ? HOLD_SLACK : TAP_DISTANCE)) return
      this.dragging = true
      this.release()
      const scale = 4.2 / Math.min(innerWidth, innerHeight)
      const dx = (e.clientX - last.x) * scale
      const dy = (e.clientY - last.y) * scale
      const dt = Math.max(1, e.timeStamp - last.time) / 1000
      if (this.heavy) {
        this.pending.add(new Vector2(dx, dy)).clampLength(0, HEAVY_LAG)
        last = { x: e.clientX, y: e.clientY, time: e.timeStamp }
        return
      }
      this.rotate(dx, dy)
      this.spin.x += (dx / dt - this.spin.x) * 0.4
      this.spin.y += (dy / dt - this.spin.y) * 0.4
      last = { x: e.clientX, y: e.clientY, time: e.timeStamp }
    })
    const release = (e: PointerEvent, tap: boolean) => {
      if (e.pointerId !== this.pointer) return
      this.pointer = null
      this.pending.set(0, 0)
      const held = this.holding
      this.release()
      if (tap && !held && !this.dragging && e.timeStamp - start.time < TAP_TIME) onTap(e.clientX, e.clientY)
      // Si el dedo se detuvo antes de soltar, no hay inercia.
      if (!this.heavy && e.timeStamp - last.time > 80) this.spin.x = this.spin.y = 0
    }
    element.addEventListener('pointerup', (e) => release(e, true))
    element.addEventListener('pointercancel', (e) => release(e, false))
  }

  update(dt: number) {
    const waited = performance.now() - this.pressed
    if (this.holdable && this.pointer !== null && !this.dragging && !this.holding && waited > (this.heavy ? BOOST_TIME : HOLD_TIME)) {
      this.holding = true
      this.onHold(true)
    }
    if (this.pointer !== null && !this.heavy) {
      this.pending.set(0, 0)
      return
    }
    if (this.pointer !== null && this.dragging) {
      const wanted = this.pending.clone().multiplyScalar(7).clampLength(0, HEAVY_SPEED)
      const ease = 1 - Math.exp(-18 * dt)
      this.spin.x += (wanted.x - this.spin.x) * ease
      this.spin.y += (wanted.y - this.spin.y) * ease
      this.rotate(this.spin.x * dt, this.spin.y * dt)
      this.pending.x -= this.spin.x * dt
      this.pending.y -= this.spin.y * dt
      return
    }
    this.rotate(this.spin.x * dt, this.spin.y * dt)
    const friction = Math.exp((this.heavy ? -1.7 : -4) * dt)
    this.spin.x *= friction
    this.spin.y *= friction
  }

  stop() {
    this.spin.x = this.spin.y = 0
    this.pending.set(0, 0)
    this.release()
  }

  private release() {
    if (!this.holding) return
    this.holding = false
    this.onHold(false)
  }

  private rotate(yaw: number, pitch: number) {
    this.target.quaternion
      .premultiply(new Quaternion().setFromAxisAngle(Y, yaw))
      .premultiply(new Quaternion().setFromAxisAngle(X, pitch))
      .normalize()
  }
}
