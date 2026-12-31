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
 * Cuando girar la forma mueve al robot, el dedo es un pad invisible: donde se apoya es el centro, y hacia donde se
 * aparta gira la forma, tanto más deprisa cuanto más lejos, sin pasar de `speed`, y sigue mientras no se suelte.
 * `ease` es lo que tarda en hacer caso y `friction`, lo que frena al soltar: en el aire tiene más inercia.
 */
const DRIVES = {
  walk: { speed: 1.35, ease: 12, friction: 6, hold: HOLD_TIME },
  fly: { speed: 2.1, ease: 6, friction: 1.7, hold: BOOST_TIME },
}
/** Radio del pad, en píxeles. Si el dedo se va más lejos arrastra el centro: así cambiar de sentido es inmediato. */
const PAD = 60
/** Cerca del centro no hace nada. */
const PAD_REST = 8
/** Si se vuelve a pulsar antes de estos milisegundos, despega con la carrera que llevaba al soltar. */
const RUN_UP = 350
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
  /** Centro del pad y lo que el dedo se aparta de él. */
  private readonly center = new Vector2()
  private readonly push = new Vector2()
  /** Giro que llevaba al soltar, y cuándo fue. */
  private run = { x: 0, y: 0, time: -Infinity }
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
      this.pressed = performance.now()
      if (this.pressed - this.run.time > RUN_UP) this.run = { ...this.spin, time: 0 }
      this.center.set(e.clientX, e.clientY)
      this.push.set(0, 0)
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
      if (this.drive) {
        const at = new Vector2(e.clientX, e.clientY)
        this.push.copy(at).sub(this.center).clampLength(0, PAD)
        this.center.copy(at).sub(this.push)
        last = { x: e.clientX, y: e.clientY, time: e.timeStamp }
        return
      }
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
      this.push.set(0, 0)
      if (this.dragging) this.run = { ...this.spin, time: performance.now() }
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
    if (this.pointer !== null && !drive) return
    if (drive && this.pointer !== null && (this.dragging || !this.holding)) {
      const wanted = this.dragging ? this.wanted(drive.speed) : this.run
      const ease = 1 - Math.exp(-drive.ease * dt)
      this.spin.x += (wanted.x - this.spin.x) * ease
      this.spin.y += (wanted.y - this.spin.y) * ease
    } else {
      const friction = Math.exp(-(drive ? drive.friction : 4) * dt)
      this.spin.x *= friction
      this.spin.y *= friction
    }
    this.rotate(this.spin.x * dt, this.spin.y * dt)
  }

  /** Giro que pide el pad: la forma va hacia donde el dedo, como al arrastrarla. */
  private wanted(speed: number): Vector2 {
    const push = Math.max(0, this.push.length() - PAD_REST) / (PAD - PAD_REST)
    return this.push.clone().setLength(push * speed * (this.drive === 'walk' ? this.pace : 1))
  }

  stop() {
    this.spin.x = this.spin.y = 0
    this.push.set(0, 0)
    this.run.x = this.run.y = 0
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
