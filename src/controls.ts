import { Quaternion, Vector3 } from 'three'
import type { Object3D } from 'three'

const TAP_DISTANCE = 10
const TAP_TIME = 400
const X = new Vector3(1, 0, 0)
const Y = new Vector3(0, 1, 0)

/** Arrastrar gira el objeto (con inercia); un toque corto avisa con su posición en pantalla. */
export class Controls {
  private readonly target: Object3D
  private readonly spin = { x: 0, y: 0 }
  private pointer: number | null = null
  private dragging = false

  constructor(element: HTMLElement, target: Object3D, onTap: (x: number, y: number) => void) {
    this.target = target
    let start = { x: 0, y: 0, time: 0 }
    let last = { x: 0, y: 0, time: 0 }

    element.addEventListener('pointerdown', (e) => {
      if (this.pointer !== null) return
      this.pointer = e.pointerId
      element.setPointerCapture(e.pointerId)
      this.dragging = false
      this.spin.x = this.spin.y = 0
      start = last = { x: e.clientX, y: e.clientY, time: e.timeStamp }
    })
    element.addEventListener('pointermove', (e) => {
      if (e.pointerId !== this.pointer) return
      if (!this.dragging && Math.hypot(e.clientX - start.x, e.clientY - start.y) < TAP_DISTANCE) return
      this.dragging = true
      const scale = 4.2 / Math.min(innerWidth, innerHeight)
      const dx = (e.clientX - last.x) * scale
      const dy = (e.clientY - last.y) * scale
      const dt = Math.max(1, e.timeStamp - last.time) / 1000
      this.rotate(dx, dy)
      this.spin.x += (dx / dt - this.spin.x) * 0.4
      this.spin.y += (dy / dt - this.spin.y) * 0.4
      last = { x: e.clientX, y: e.clientY, time: e.timeStamp }
    })
    const release = (e: PointerEvent, tap: boolean) => {
      if (e.pointerId !== this.pointer) return
      this.pointer = null
      if (tap && !this.dragging && e.timeStamp - start.time < TAP_TIME) onTap(e.clientX, e.clientY)
      // Si el dedo se detuvo antes de soltar, no hay inercia.
      if (e.timeStamp - last.time > 80) this.spin.x = this.spin.y = 0
    }
    element.addEventListener('pointerup', (e) => release(e, true))
    element.addEventListener('pointercancel', (e) => release(e, false))
  }

  update(dt: number) {
    if (this.pointer !== null) return
    this.rotate(this.spin.x * dt, this.spin.y * dt)
    const friction = Math.exp(-4 * dt)
    this.spin.x *= friction
    this.spin.y *= friction
  }

  stop() {
    this.spin.x = this.spin.y = 0
  }

  private rotate(yaw: number, pitch: number) {
    this.target.quaternion
      .premultiply(new Quaternion().setFromAxisAngle(Y, yaw))
      .premultiply(new Quaternion().setFromAxisAngle(X, pitch))
      .normalize()
  }
}
