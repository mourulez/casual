import { Vector2, Vector3 } from 'three'
import { Extrusion } from './surface.ts'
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
  /** Pared a la que se arrima en las paradas: baja recta y sigue en arco. */
  wall: { straight: number; radius: number }
}

/** Lado de la cara de arriba, y también la altura. */
export const PLATFORM_SIZE = 1.16
export const PLATFORM_EDGE = 0.17
/** Tramos rectos con los que se traza cada lateral curvo. */
const CURVE_STEPS = 20
/** Segundos que espera en cada parada: el momento para subirse. */
const WAIT = 2
const TRAVEL = 2.8

/**
 * Cubo con los laterales en curva: cada uno encaja en la pared de su parada, así que se estrecha hacia abajo.
 * Está centrado en el origen y va de lado a lado en el eje x.
 */
export class Block implements Surface {
  readonly half = new Vector3().setScalar(PLATFORM_SIZE / 2)
  /** El perfil se extruye en su eje x, así que aquí x y z van cambiados. */
  private readonly shape: Extrusion

  constructor({ straight, radius }: PlatformRoute['wall']) {
    const half = PLATFORM_SIZE / 2
    const right = [new Vector2(half, half)]
    // El arco acaba donde empieza el canto redondo de abajo; si siguiera, el núcleo del perfil se cruzaría consigo mismo.
    const end = Math.asin((PLATFORM_SIZE - straight - PLATFORM_EDGE) / (radius - PLATFORM_EDGE))
    const onArc = (angle: number) =>
      new Vector2(half - radius + Math.cos(angle) * radius, half - straight - Math.sin(angle) * radius)
    for (let i = 0; i < CURVE_STEPS; i++) right.push(onArc((end * i) / CURVE_STEPS))
    // Desde ahí, recto por la tangente hasta la cara de abajo.
    const last = onArc(end)
    right.push(new Vector2(last.x - (last.y + half) * Math.tan(end), -half))
    const left = right.map((p) => new Vector2(-p.x, p.y))
    this.shape = new Extrusion([...left, ...right.reverse()], half, PLATFORM_EDGE, 0)
  }

  project(p: Vector3): SurfacePoint {
    const { point, normal } = this.shape.project(new Vector3(p.z, p.y, p.x))
    return { point: new Vector3(point.z, point.y, point.x), normal: new Vector3(normal.z, normal.y, normal.x) }
  }
}

/** Bloque siempre derecho que se desliza por el aire. Se puede caminar sobre él. */
export class Platform implements Surface {
  readonly half: Vector3
  private readonly block: Block
  readonly route: PlatformRoute
  /** Centro de la cara de arriba. */
  readonly position = new Vector3()
  /** Parada en la que está o, si va de camino, a la que se dirige. */
  next: 0 | 1 = 0
  docked = true
  private time = 0

  constructor(route: PlatformRoute) {
    this.route = route
    this.block = new Block(route.wall)
    this.half = this.block.half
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

  /** Con `held`, la próxima parada está ocupada: se queda esperando en lo alto. */
  update(dt: number, held = false) {
    const middle = TRAVEL / 2
    const waits = held && !this.docked && this.time <= middle
    this.time += dt
    if (waits) this.time = Math.min(this.time, middle)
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
    return this.projectAt(this.position, p)
  }

  /** Si algo a esta distancia de `p` chocaría con la plataforma parada en `dock`. */
  hits(dock: 0 | 1, p: Vector3, distance: number): boolean {
    const { point, normal } = this.projectAt(this.route.docks[dock].center, p)
    return p.clone().sub(point).dot(normal) < distance
  }

  /** Si está parada en `dock`, llegando o acabando de salir. */
  occupies(dock: 0 | 1): boolean {
    if (this.docked) return this.next === dock
    // Esperando en lo alto no ocupa ninguna: si no, robot y plataforma podrían esperarse para siempre.
    return this.next === dock ? this.time > TRAVEL / 2 : this.time < TRAVEL / 2
  }

  private projectAt(top: Vector3, p: Vector3): SurfacePoint {
    const center = top.clone()
    center.y -= PLATFORM_SIZE / 2
    const { point, normal } = this.block.project(p.clone().sub(center))
    return { point: point.add(center), normal }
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
