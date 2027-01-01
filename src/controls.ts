import { Vector2 } from 'three'

/** Lo que hay que mantener el dedo quieto para despegar, y para volver a dar gas en el aire, en milisegundos. */
const HOLD_TIME = { walking: 170, airborne: 100 }
/** Lo que frena al soltar el dedo: en el aire tiene más inercia. */
const FRICTION = { walking: 6, airborne: 2.5 }
/** Lo que tiene que moverse el dedo para empezar a dirigir al robot, y lo que puede temblar sin que cuente como moverse. */
const DRAG_DISTANCE = 10
const STILL = 3
/** Velocidad del robot con el pad a tope: andando va más deprisa que volando. */
export const PAD_SPEED = { walking: 3.3, airborne: 2.4 }
/** Lo que tarda en hacer caso, y en perder en el aire la carrera que traía del suelo. */
const EASE = 10
const EASE_RUN = 3.5
/** Radio del pad, en píxeles. Si el dedo se va más lejos arrastra el centro: así cambiar de sentido es inmediato. */
const PAD = 60
/** Cerca del centro no hace nada. */
const PAD_REST = 8
/** Si se vuelve a pulsar antes de estos milisegundos, despega con la carrera que llevaba al soltar. */
const RUN_UP = 350
/** Doble toque: lo que dura como mucho el primero, lo que puede tardar el segundo y lo que puede apartarse, en píxeles. */
const TAP = { time: 170, gap: 300, distance: 45 }
/** Si el segundo toque se queda pulsado, los motores esperan esto: así no salen sin querer. */
const AFTER_TAP = 400
/** Al agarrarse a una pared se queda quieto esto antes de seguir al dedo: da tiempo a soltar y saltar desde ahí. */
const GRAB_TIME = 400

/**
 * El control del robot, con un solo dedo. Es un pad invisible: donde se apoya es el centro, y el robot va hacia donde se
 * aparta, tanto más deprisa cuanto más lejos, hasta que se suelta. Dejar pulsado sin mover avisa para despegar,
 * y dos toques seguidos, para hacer el molinillo.
 */
export class Controls {
  /** Velocidad que lleva el robot, hacia la derecha y hacia abajo de la pantalla. */
  readonly flow = new Vector2()
  /** Cuántas veces se ha apoyado el dedo: cambia con cada gesto. */
  touches = 0
  /** El robot está en el aire. */
  airborne = false

  private readonly onHold: (on: boolean) => void
  private readonly onDoubleTap: () => void
  private pointer: number | null = null
  private dragging = false
  private holding = false
  /** Desde cuándo está quieto el dedo. */
  private pressed = 0
  /** Cuándo se apoyó, y cuándo acabó el último toque corto. */
  private touched = 0
  private tapped = -Infinity
  /** El dedo que está puesto es el segundo de un doble toque. */
  private second = false
  /** Dónde se apoyó el dedo y dónde se paró por última vez. */
  private readonly start = new Vector2()
  private readonly still = new Vector2()
  /** Centro del pad y lo que el dedo se aparta de él. */
  private readonly center = new Vector2()
  private readonly push = new Vector2()
  /** Velocidad que llevaba al soltar, y cuándo fue. */
  private readonly run = new Vector2()
  private released = -Infinity
  /** Gesto con el que se agarró a una pared, y hasta cuándo no se le hace caso. */
  private grabbed = { touch: -1, until: 0 }

  /** `onHold`: el dedo se ha quedado pulsado, o se ha soltado después. `onDoubleTap`: dos toques seguidos. */
  constructor(element: HTMLElement, onHold: (on: boolean) => void, onDoubleTap: () => void) {
    this.onHold = onHold
    this.onDoubleTap = onDoubleTap
    element.addEventListener('pointerdown', (e) => {
      if (this.pointer !== null) return
      element.setPointerCapture(e.pointerId)
      this.pointer = e.pointerId
      this.touches++
      this.dragging = false
      this.pressed = this.touched = performance.now()
      if (this.pressed - this.released > RUN_UP) this.run.copy(this.flow)
      this.push.set(0, 0)
      // `start` aún guarda dónde fue el toque anterior.
      const near = this.start.distanceTo(new Vector2(e.clientX, e.clientY)) < TAP.distance
      this.second = near && this.pressed - this.tapped < TAP.gap
      for (const point of [this.start, this.still, this.center]) point.set(e.clientX, e.clientY)
      // Ya al apoyar el segundo: la respuesta es inmediata.
      if (this.second) this.onDoubleTap()
    })
    element.addEventListener('pointermove', (e) => {
      if (e.pointerId === this.pointer) this.drag(new Vector2(e.clientX, e.clientY))
    })
    const release = (e: PointerEvent) => {
      if (e.pointerId !== this.pointer) return
      const now = performance.now()
      const tap = e.type === 'pointerup' && !this.dragging && !this.holding && !this.second && now - this.touched < TAP.time
      this.tapped = tap ? now : -Infinity
      this.pointer = null
      this.push.set(0, 0)
      if (this.dragging) {
        this.run.copy(this.flow)
        this.released = now
      }
      this.letGo()
    }
    element.addEventListener('pointerup', release)
    element.addEventListener('pointercancel', release)
  }

  private drag(at: Vector2) {
    if (!this.dragging && at.distanceTo(this.start) < (this.holding ? STILL : DRAG_DISTANCE)) {
      // Un arrastre que empieza despacio no es dejar pulsado: la espera cuenta desde que el dedo se para.
      if (at.distanceTo(this.still) > STILL) {
        this.still.copy(at)
        this.pressed = performance.now()
      }
      return
    }
    // Si ya estaba dejando pulsado lo sigue estando: el mismo dedo sostiene al robot y lo dirige.
    this.dragging = true
    this.push.copy(at).sub(this.center).clampLength(0, PAD)
    this.center.copy(at).sub(this.push)
  }

  update(dt: number) {
    const now = performance.now()
    const mode = this.airborne ? 'airborne' : 'walking'
    const touching = this.pointer !== null
    if (touching && !this.dragging && !this.holding && now - this.pressed > (this.second ? AFTER_TAP : HOLD_TIME[mode])) {
      this.holding = true
      this.onHold(true)
    }
    if (this.grabbed.touch === this.touches && now < this.grabbed.until) return
    if (touching && (this.dragging || !this.holding)) {
      const wanted = this.dragging ? this.wanted(PAD_SPEED[mode]) : this.run
      // Al despegar en carrera no frena de golpe.
      const running = this.airborne && this.flow.length() > PAD_SPEED.airborne && wanted.dot(this.flow) > 0
      this.flow.lerp(wanted, 1 - Math.exp(-(running ? EASE_RUN : EASE) * dt))
    } else {
      this.flow.multiplyScalar(Math.exp(-FRICTION[mode] * dt))
    }
  }

  /** Se ha agarrado a una pared: pierde la carrera y, si el dedo sigue puesto, espera un momento. */
  grab() {
    this.flow.set(0, 0)
    this.grabbed = { touch: this.touches, until: performance.now() + GRAB_TIME }
  }

  /** Deja al robot parado y sin motores, aunque el dedo siga puesto. */
  stop() {
    for (const speed of [this.flow, this.push, this.run]) speed.set(0, 0)
    this.airborne = false
    this.tapped = -Infinity
    this.letGo()
  }

  /** Velocidad que pide el pad. */
  private wanted(most: number): Vector2 {
    const push = Math.max(0, this.push.length() - PAD_REST) / (PAD - PAD_REST)
    return this.push.clone().setLength(push * most)
  }

  private letGo() {
    if (!this.holding) return
    this.holding = false
    this.onHold(false)
  }
}
