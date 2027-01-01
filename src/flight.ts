import type { Vector3 } from 'three'
import { SPIN, spinHeight } from './spin.ts'
import { signedDistance } from './surface.ts'
import type { Surface, SurfacePoint } from './surface.ts'

/** Lo que tardan los micromotores en salir de las pezuñas antes de levantar al robot. */
const WARM_UP = 0.06
/** Aunque se suelte enseguida, empujan esto: el despegue más corto ya es un salto. */
const MIN_BURN = 0.04
/** Arranca de golpe y llega frenando: `EASE` dice desde cuánto antes del tope. */
const THRUST = 80
const RISE = 10
const EASE = 1.5
/** El golpe con el que sale del suelo. */
const KICK = 3.5
/** Lo que sube como mucho sobre el sitio del que despegó, pase por donde pase: ahí los motores ya solo lo sostienen. */
export const CEILING = 2.15
const GRAVITY = 14
/** Al soltar mientras sube frena así de rápido: la altura depende de cuánto se mantiene pulsado. */
const BRAKE = 120
/** No cae más deprisa que esto: da tiempo a elegir dónde. */
const FALL = 3.7
/** Si algo lo ha empujado por encima de su tope, vuelve a él así de despacio. */
const SINK = 1.2
/** Segundos que duran los motores con la batería llena, si el nivel no dice otra cosa, y parte que se recupera por segundo al pisar. */
const FUEL = 1 / 0.32
const REFILL = 0.5

/** Con más pendiente que esto no se puede aterrizar. */
const LEVEL = 0.35

/** Lo que hay justo debajo de un punto, si `up` es hacia arriba. Lo que quede por encima, como una plataforma, no cuenta. */
export function below(surface: Surface, p: Vector3, up: Vector3): SurfacePoint {
  const at = p.clone()
  for (let depth = 0; depth < 5; ) {
    const distance = signedDistance(surface, at)
    if (distance < 2e-3) {
      const ground = surface.project(at)
      if (ground.normal.dot(up) > LEVEL || distance < -0.05) return ground
    }
    const step = Math.max(0.01, distance * 0.95)
    at.addScaledVector(up, -step)
    depth += step
  }
  return surface.project(p)
}

/** Vuelo del robot: sube mientras se mantiene pulsado y quede batería, y después cae. */
export class Flight {
  /** Tiene las patas en el aire. */
  airborne = false
  /** Velocidad hacia arriba. */
  speed = 0
  height = 0
  /** De 0 a 1. Solo la gastan los motores. */
  battery = 1
  /** Segundos que lleva haciendo el molinillo; nada si no lo hace. */
  spin: number | null = null
  /** Hasta dónde puede subir en este vuelo, medido desde el planeta. */
  private limit = CEILING
  /** Segundos con los motores a tope; negativo mientras salen y nada si están apagados. */
  private burning: number | null = null
  private held = false
  /** Parte de la batería que gastan los motores por segundo. */
  private readonly burn: number

  /** `fuel`: segundos que dan de sí los motores con la batería llena. */
  constructor(fuel = FUEL) {
    this.burn = 1 / fuel
  }

  /** Los motores empujan o están a punto. */
  get thrusting(): boolean {
    return this.burning !== null
  }

  /** Lo que le falta para pisar si ya está cayendo; infinito si no. */
  get falling(): number {
    if (!this.airborne || this.thrusting || this.speed > 0) return Infinity
    return this.spin !== null && this.spin < SPIN.fall ? Infinity : this.height
  }

  /** Hace el molinillo: flota un momento sin motores y baja. Solo sale del suelo. */
  whirl() {
    if (!this.airborne && !this.thrusting && this.spin === null) this.spin = 0
  }

  reset() {
    this.airborne = false
    this.speed = 0
    this.height = 0
    this.battery = 1
    this.burning = null
    this.held = false
    this.spin = null
  }

  /** Se suelta de donde estaba agarrado: cae sin motores hasta que se vuelva a pulsar. */
  drop() {
    this.airborne = true
    this.speed = 0
    this.burning = null
    this.spin = null
  }

  /** Se queda donde está: apaga los motores aunque siga pulsado. */
  land() {
    this.airborne = false
    this.speed = 0
    this.burning = null
    this.spin = null
  }

  /** Apaga los motores: si está en el aire, cae. */
  cut() {
    this.burning = null
    this.held = false
  }

  /** Va a despegar en este fotograma. */
  leaving(dt: number): boolean {
    return !this.airborne && this.burning !== null && this.burning + dt >= 0
  }

  /** Despega sin el golpe hacia arriba: `rise` es lo que subirá como mucho desde aquí. */
  leap(altitude: number, rise: number) {
    this.airborne = true
    this.speed = 0
    this.limit = altitude + rise
  }

  hold(on: boolean) {
    this.held = on
    // En el aire los motores ya están fuera.
    if (on && this.burning === null) this.burning = this.airborne ? 0 : -WARM_UP
  }

  /** Mueve `position`. `ground`: lo que tiene debajo; `up`, hacia arriba; `altitude`, lo que se ha alejado del planeta, sin contar lo que tenga encima. */
  update(dt: number, position: Vector3, { point }: SurfacePoint, up: Vector3, altitude: number) {
    if (!this.airborne) this.limit = altitude + CEILING
    if (this.burning !== null) {
      this.burning += dt
      if (this.burning >= 0) {
        if (!this.airborne) this.speed = KICK
        this.airborne = true
        this.battery = Math.max(0, this.battery - this.burn * dt)
        if (this.battery === 0 || (!this.held && this.burning > MIN_BURN)) this.burning = null
      }
    }
    if (this.spin !== null) {
      this.spin += dt
      if (this.spin >= SPIN.leave) this.airborne = true
      if (this.spin >= SPIN.land) this.spin = null
    }
    if (!this.airborne) {
      this.battery = Math.min(1, this.battery + REFILL * dt)
      return
    }

    const height = position.clone().sub(point).dot(up)
    if (this.thrusting) {
      const top = Math.max(-SINK, RISE * Math.min(1, (this.limit - altitude) * EASE))
      this.speed = Math.min(top, this.speed + THRUST * dt)
    } else if (this.spin !== null) {
      // Lo lleva el giro. Si cambia el suelo de debajo, no da tirones.
      this.speed = Math.max(-FALL, Math.min(RISE, (spinHeight(this.spin) - height) / dt))
    } else {
      // Ni con el impulso que lleva pasa del tope.
      const coast = Math.sqrt(2 * BRAKE * Math.max(0, this.limit - altitude))
      this.speed = Math.max(-FALL, Math.min(coast, this.speed) - (this.speed > 0 ? BRAKE : GRAVITY) * dt)
    }
    this.height = height + this.speed * dt
    // También toca suelo si es una loma la que viene hacia él.
    if (this.height <= 0) {
      this.height = 0
      if (!this.thrusting && this.spin === null) {
        this.airborne = false
        this.speed = 0
      }
      position.copy(point)
    } else {
      position.addScaledVector(up, this.speed * dt)
    }
  }
}
