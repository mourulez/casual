import { Vector3 } from 'three'

export interface SurfacePoint {
  point: Vector3
  normal: Vector3
}

/** Una forma sobre la que se puede caminar: solo necesita proyectar puntos a su superficie. */
export interface Surface {
  /** Mitad de la caja centrada en el origen que envuelve la forma. */
  readonly half: Vector3
  project(p: Vector3): SurfacePoint
  /** Distancia con signo, si se puede saber sin proyectar. Lejos de la superficie puede ser algo aproximada. */
  distance?(p: Vector3): number
  /** Dónde poner un pie cerca de un punto, si hay sitios que es mejor no pisar. */
  dry?(p: Vector3): Vector3
}

/** Distancia con signo a una forma: negativa por dentro. */
export function signedDistance(surface: Surface, p: Vector3): number {
  if (surface.distance) return surface.distance(p)
  const { point, normal } = surface.project(p)
  return p.clone().sub(point).dot(normal)
}

/** Esfera centrada en el origen. */
export class Sphere implements Surface {
  readonly half: Vector3
  readonly radius: number

  constructor(radius: number) {
    this.radius = radius
    this.half = new Vector3(radius, radius, radius)
  }

  project(p: Vector3): SurfacePoint {
    const normal = p.lengthSq() < 1e-12 ? new Vector3(0, 1, 0) : p.clone().normalize()
    return { point: normal.clone().multiplyScalar(this.radius), normal }
  }

  distance(p: Vector3): number {
    return p.length() - this.radius
  }
}

/** Aparta un punto hasta que quede a cierta distancia de la forma, también en un rincón entre varias paredes. */
export function keepClear(surface: Surface, p: Vector3, distance: number) {
  for (let i = 0; i < 16; i++) {
    const { point, normal } = surface.project(p)
    const gap = p.clone().sub(point).dot(normal)
    if (gap > distance - 1e-3) return
    p.addScaledVector(normal, distance - gap)
  }
}
