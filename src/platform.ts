import { Vector3 } from 'three'
import type { Surface, SurfacePoint } from './surface.ts'

/** Sitio donde para la plataforma. */
export interface Dock {
  /** Centro de la cara de arriba de la plataforma cuando está parada aquí. */
  center: Vector3
  /** Punto de la forma desde el que se sube y al que se baja. */
  edge: Vector3
}

/** Recorrido de una plataforma: va y viene entre dos paradas subiendo en arco. */
export interface PlatformRoute {
  docks: [Dock, Dock]
  /** Altura del arco sobre las paradas. */
  rise: number
}

export const PLATFORM_RADIUS = 0.58
/** Mitad del grosor; el canto es un semicírculo. */
export const PLATFORM_EDGE = 0.07
/** Segundos que espera en cada parada: el momento para subirse. */
const WAIT = 2
const TRAVEL = 2.8

/** Disco siempre horizontal que se desliza por el aire. Se puede caminar sobre él. */
export class Platform implements Surface {
  readonly half = new Vector3(PLATFORM_RADIUS, PLATFORM_EDGE, PLATFORM_RADIUS)
  readonly route: PlatformRoute
  /** Centro de la cara de arriba. */
  readonly position = new Vector3()
  /** Parada en la que está o, si va de camino, a la que se dirige. */
  next: 0 | 1 = 0
  docked = true
  private time = 0

  constructor(route: PlatformRoute) {
    this.route = route
    this.reset()
  }

  /** Parte de la espera que queda, de 1 a 0; en marcha es 0. */
  get waiting(): number {
    return this.docked ? 1 - this.time / WAIT : 0
  }

  reset() {
    this.next = 0
    this.docked = true
    this.time = 0
    this.position.copy(this.route.docks[0].center)
  }

  update(dt: number) {
    this.time += dt
    const duration = this.docked ? WAIT : TRAVEL
    if (this.time >= duration) {
      this.time -= duration
      if (this.docked) this.next = this.next ? 0 : 1
      this.docked = !this.docked
    }
    const to = this.route.docks[this.next].center
    if (this.docked) this.position.copy(to)
    else this.position.copy(this.pointAt(this.time / TRAVEL))
  }

  /** Punto del viaje hacia la próxima parada, con `t` de 0 a 1; arranca y frena con suavidad. */
  private pointAt(t: number): Vector3 {
    const { docks, rise } = this.route
    const angle = t * t * (3 - 2 * t) * Math.PI
    const point = docks[1 - this.next].center.clone().lerp(docks[this.next].center, (1 - Math.cos(angle)) / 2)
    point.y += Math.sin(angle) * rise
    return point
  }

  project(p: Vector3): SurfacePoint {
    const center = this.position.clone()
    center.y -= PLATFORM_EDGE
    const inner = p.clone().sub(center).setY(0).clampLength(0, PLATFORM_RADIUS - PLATFORM_EDGE).add(center)
    const normal = p.clone().sub(inner)
    if (normal.lengthSq() < 1e-12) normal.set(0, 1, 0)
    normal.normalize()
    return { point: inner.addScaledVector(normal, PLATFORM_EDGE), normal }
  }
}

/** Lo más alto del recorrido. */
export function summit({ docks, rise }: PlatformRoute): Vector3 {
  const top = docks[0].center.clone().add(docks[1].center).multiplyScalar(0.5)
  top.y += rise
  return top
}

/** Dos superficies que se tocan, para pasar caminando de una a otra. */
export function join(a: Surface, b: Surface): Surface {
  return {
    half: a.half.clone().max(b.half),
    project(p) {
      const onA = a.project(p)
      const onB = b.project(p)
      return onA.point.distanceToSquared(p) <= onB.point.distanceToSquared(p) ? onA : onB
    },
  }
}
