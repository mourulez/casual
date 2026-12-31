import { Quaternion, Vector2, Vector3 } from 'three'
import type { Object3D } from 'three'

const TAP_DISTANCE = 10
const TAP_TIME = 400
/** Lo que hay que mantener el dedo quieto para despegar, y para volver a dar gas en el aire. */
const HOLD_TIME = 170
const BOOST_TIME = 100
/** Lo que puede temblar el dedo sin que cuente como moverse. */
const STILL = 3
/**
 * Cuando girar la forma mueve al robot, la forma pesa: sigue al dedo con un poco de retraso (`lag`, en radianes), no
 * pasa de `speed`, gira `grip` veces lo que en los demás niveles y al soltar pierde el impulso según `friction`. Andando, el suelo va pegado al dedo y se para pronto; en el aire sigue planeando.
 */
const DRIVES = {
  walk: { grip: 0.62, speed: 1.35, lag: 0.4, friction: 5, hold: HOLD_TIME },
  fly: { grip: 1, speed: 2.1, lag: 0.7, friction: 1.7, hold: BOOST_TIME },
}
/** Con el dedo recién puesto casi no frena: así se puede despegar en carrera. */
const RUN_UP = 1
const X = new Vector3(1, 0, 0)
const Y = new Vector3(0, 1, 0)

/** Arrastrar gira el objeto (con inercia); un toque corto avisa con su posición en pantalla. */
export class Controls {
  private readonly target: Object3D
  private readonly spin = { x: 0, y: 0 }
  private pointer: number | null = null
  private dragging = false
  private pressed = 0
  /** Cómo se mueve el robot al girar la forma; nada si solo se gira la vista. Entonces tampoco se puede dejar pulsado. */
  drive: keyof typeof DRIVES | null = null
  /** En un mapa más grande, girar lo mismo es andar más: cuánto hay que frenarlo para que el robot no corra más de la cuenta. */
  pace = 1
  /** Eje del giro al arrastrar de lado. */
  readonly axis = Y.clone()
  private holding = false
  /** Giro que el dedo ha pedido y la forma aún no ha dado. */
  private readonly pending = new Vector2()
  private readonly onHold: (on: boolean) => void

  constructor(element: HTMLElement, target: Object3D, onTap: (x: number, y: number) => void, onHold: (on: boolean) => void) {
    this.target = target
    this.onHold = onHold
    let start = { x: 0, y: 0, time: 0 }
    let still = { x: 0, y: 0 }
    let last = { x: 0, y: 0, time: 0 }

    element.addEventListener('pointerdown', (e) => {
      if (this.pointer !== null) return
      this.pointer = e.pointerId
      element.setPointerCapture(e.pointerId)
      this.dragging = false
      if (!this.drive) this.spin.x = this.spin.y = 0
      this.pending.set(0, 0)
      this.pressed = performance.now()
      start = last = { x: e.clientX, y: e.clientY, time: e.timeStamp }
      still = { x: e.clientX, y: e.clientY }
    })
    element.addEventListener('pointermove', (e) => {
      if (e.pointerId !== this.pointer) return
      if (!this.dragging && Math.hypot(e.clientX - start.x, e.clientY - start.y) < (this.holding ? STILL : TAP_DISTANCE)) {
        // Un arrastre que empieza despacio no es dejar pulsado: la espera cuenta desde que el dedo se para.
        if (Math.hypot(e.clientX - still.x, e.clientY - still.y) > STILL) {
          still = { x: e.clientX, y: e.clientY }
          this.pressed = performance.now()
        }
        return
      }
      // Si ya estaba dejando pulsado lo sigue estando: el mismo dedo sostiene al robot y mueve la forma.
      this.dragging = true
      const scale = 4.2 / Math.min(innerWidth, innerHeight)
      const dx = (e.clientX - last.x) * scale
      const dy = (e.clientY - last.y) * scale
      const dt = Math.max(1, e.timeStamp - last.time) / 1000
      if (this.drive) {
        const { grip, lag } = DRIVES[this.drive]
        this.pending.add(new Vector2(dx, dy).multiplyScalar(grip)).clampLength(0, lag)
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
      if (!this.drive && e.timeStamp - last.time > 80) this.spin.x = this.spin.y = 0
    }
    element.addEventListener('pointerup', (e) => release(e, true))
    element.addEventListener('pointercancel', (e) => release(e, false))
  }

  update(dt: number) {
    const waited = performance.now() - this.pressed
    const drive = this.drive && DRIVES[this.drive]
    const waiting = this.pointer !== null && !this.dragging
    if (drive && waiting && !this.holding && waited > drive.hold) {
      this.holding = true
      this.onHold(true)
    }
    if (this.pointer !== null && !drive) {
      this.pending.set(0, 0)
      return
    }
    if (drive && this.pointer !== null && this.dragging) {
      const wanted = this.pending.clone().multiplyScalar(7).clampLength(0, drive.speed * (this.drive === 'walk' ? this.pace : 1))
      const ease = 1 - Math.exp(-18 * dt)
      this.spin.x += (wanted.x - this.spin.x) * ease
      this.spin.y += (wanted.y - this.spin.y) * ease
      this.rotate(this.spin.x * dt, this.spin.y * dt)
      this.pending.x -= this.spin.x * dt
      this.pending.y -= this.spin.y * dt
      return
    }
    this.rotate(this.spin.x * dt, this.spin.y * dt)
    const friction = Math.exp(-(!drive ? 4 : waiting ? RUN_UP : drive.friction) * dt)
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
      .premultiply(new Quaternion().setFromAxisAngle(this.axis, yaw))
      .premultiply(new Quaternion().setFromAxisAngle(X, pitch))
      .normalize()
  }
}
