import { Vector3 } from 'three'

export interface SurfacePoint {
  point: Vector3
  normal: Vector3
}

/** Una forma sobre la que se puede caminar: solo necesita proyectar puntos a su superficie. */
export interface Surface {
  /** Mitad del lado del cubo que envuelve la forma. */
  readonly half: number
  project(p: Vector3): SurfacePoint
}

export class RoundedCube implements Surface {
  readonly half: number
  readonly radius: number

  constructor(half: number, radius: number) {
    this.half = half
    this.radius = radius
  }

  project(p: Vector3): SurfacePoint {
    const core = this.half - this.radius
    const inner = p.clone().clampScalar(-core, core)
    const normal = p.clone().sub(inner)
    if (normal.lengthSq() < 1e-12) {
      // Dentro del núcleo: se sale por la cara más cercana.
      const axis = (['x', 'y', 'z'] as const).reduce((a, b) => (Math.abs(p[b]) > Math.abs(p[a]) ? b : a))
      const sign = p[axis] < 0 ? -1 : 1
      inner[axis] = sign * core
      normal[axis] = sign
    }
    normal.normalize()
    return { point: inner.addScaledVector(normal, this.radius), normal }
  }
}
