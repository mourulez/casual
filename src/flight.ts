import type { Vector3 } from 'three'
import { signedDistance } from './surface.ts'
import type { Surface, SurfacePoint } from './surface.ts'

/** Lo que tardan los micromotores en salir de las pezuñas antes de levantar al robot. */
const WARM_UP = 0.06
/** Aunque se suelte enseguida, empujan esto: el despegue más corto ya es un salto. */
const MIN_BURN = 0.13
const THRUST = 16
const RISE = 3
/** A esta altura los motores ya solo lo sostienen. */
export const CEILING = 1.35
/** Por encima del planeta, sin contar lo que tenga encima, tampoco pasa de aquí. */
const HIGHEST = 2.15
const GRAVITY = 4.5
/** Al soltar mientras sube frena así de rápido: la altura depende de cuánto se mantiene pulsado. */
const BRAKE = 12
/** Planeando cae siempre así de despacio. */
const GLIDE = 0.5
/** Batería por segundo con los motores a tope, y la que recupera por segundo al pisar suelo. */
const BURN = 3.2
const REFILL = 5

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

/** Vuelo del robot: subir mientras se mantiene pulsado y planear después. La forma gira debajo de él. */
export class Flight {
  /** Tiene las patas en el aire. */
  airborne = false
  /** Velocidad hacia arriba. */
  speed = 0
  height = 0
  /** Segundos con los motores a tope; negativo mientras salen y nada si están apagados. */
  private burning: number | null = null
  private held = false

  /** Los motores empujan o están a punto. */
  get thrusting(): boolean {
    return this.burning !== null
  }

  /** Volando o a punto: no puede caminar. */
  get active(): boolean {
    return this.airborne || this.thrusting
  }

  reset() {
    this.airborne = false
    this.speed = 0
    this.height = 0
    this.burning = null
    this.held = false
  }

  hold(on: boolean) {
    this.held = on
    // En el aire los motores ya están fuera.
    if (on && this.burning === null) this.burning = this.airborne ? 0 : -WARM_UP
  }

  /** Mueve `position` y devuelve la batería que queda. `ground`: lo que tiene debajo; `up`, hacia arriba; `altitude`, lo que se ha alejado del planeta. */
  update(dt: number, position: Vector3, { point }: SurfacePoint, up: Vector3, altitude: number, battery: number, full: number): number {
    if (this.burning !== null) {
      this.burning += dt
      if (this.burning >= 0) {
        this.airborne = true
        battery = Math.max(0, battery - BURN * dt)
        if (battery === 0 || (!this.held && this.burning > MIN_BURN)) this.burning = null
      }
    }
    if (!this.airborne) return Math.min(full, battery + REFILL * dt)

    const height = position.clone().sub(point).dot(up)
    if (this.thrusting) {
      const top = RISE * Math.min(1, Math.max(0, Math.min(CEILING - height, HIGHEST - altitude) * 3))
      this.speed = Math.min(top, this.speed + THRUST * dt)
    } else {
      this.speed = Math.max(-GLIDE, this.speed - (this.speed > 0 ? BRAKE : GRAVITY) * dt)
    }
    this.height = height + this.speed * dt
    // También toca suelo si es una loma la que viene hacia él.
    if (this.height <= 0) {
      this.height = 0
      if (!this.thrusting) {
        this.airborne = false
        this.speed = 0
      }
      position.copy(point)
    } else {
      position.addScaledVector(up, this.speed * dt)
    }
    return battery
  }
}
